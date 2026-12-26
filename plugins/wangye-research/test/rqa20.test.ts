import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, before, type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { downloadPNG } from "../png.ts";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
let dir: string;
let ui: typeof import("../cards.tsx") & typeof import("../plot.tsx");
before(async () => {
	dir = await mkdtemp(join(import.meta.dirname, ".rqa20-"));
	const outfile = join(dir, "ui.mjs");
	await build({
		stdin: {
			contents: `export * from '../cards.tsx'; export * from '../plot.tsx';`,
			resolveDir: import.meta.dirname,
		},
		bundle: true,
		format: "esm",
		packages: "external",
		loader: { ".module.css": "local-css" },
		jsx: "automatic",
		outfile,
	});
	ui = await import(pathToFileURL(outfile).href);
});
after(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
});
function dom(t: TestContext, html: string) {
	const win: Window & typeof globalThis = new JSDOM(`<!doctype html><body>${html}`).window;
	t.after(() => win.close());
	return win;
}
const payload = `</pre></div><svg onload="alert(1)"></svg><img src=x onerror='x'> & \n  中文`;
for (const kind of ["log", "text"] as const)
	test(`${kind} 保留换行并转义标签`, (t) => {
		const html = renderToStaticMarkup(
			createElement(ui.NoteView, { block: { kind, title: "独立标题", text: payload } }),
		);
		const body = dom(t, html).document.body;
		assert.equal(body.textContent, payload);
		assert.equal(body.querySelectorAll("*").length, 1);
		assert.equal(body.firstElementChild?.localName, kind === "log" ? "pre" : "div");
	});
test("公式参数不能注入 HTML、链接、图片或样式", (t) => {
	const tex = [
		String.raw`\href{javascript:alert(1)}{x}`,
		String.raw`\includegraphics{https://example.invalid/x}`,
		String.raw`\htmlStyle{position:fixed}{x}`,
		`\\text{${payload}}`,
	];
	for (const text of tex) {
		const html = renderToStaticMarkup(
			createElement(ui.NoteView, { block: { kind: "formula", title: "独立标题", text: `\\[ ${text} \\]` } }),
		);
		const body = dom(t, html).document.body;
		assert.equal(body.querySelector("[data-tex]")?.getAttribute("data-tex"), `$$${text}$$`);
		assert.equal(body.querySelector('script,img,a,[href],[src],[onload],[onerror],[style*="fixed"]'), null);
	}
});
function mock(t: TestContext, html: string) {
	const win = dom(t, html);
	const blobs: Blob[] = [];
	const released: string[] = [];
	const sizes: number[][] = [];
	const names: string[] = [];
	win.URL.createObjectURL = (b) => `blob:${blobs.push(b as Blob)}`;
	win.URL.revokeObjectURL = (url) => released.push(url);
	Object.assign(win, { setTimeout: (fn: () => void) => fn() });
	win.HTMLImageElement.prototype.decode = async () => {};
	Object.assign(win.HTMLCanvasElement.prototype, {
		getContext: () => ({ fillRect() {}, drawImage() {} }),
		toBlob(this: HTMLCanvasElement, cb: BlobCallback, type: string) {
			sizes.push([this.width, this.height]);
			cb(new Blob(["mock"], { type }));
		},
	});
	win.HTMLAnchorElement.prototype.click = function () {
		names.push(this.download);
	};
	return { win, root: win.document.body, blobs, released, sizes, names };
}
test("真实 Plot 导出保留裁剪，标题和轴标签不能注入 SVG", async (t) => {
	const html = renderToStaticMarkup(
		createElement(ui.Plot, {
			block: {
				kind: "line",
				title: "模拟",
				xLabel: payload,
				series: [
					{
						name: "甲",
						points: [
							[0, 1],
							[1, 2],
						],
					},
				],
			},
		}),
	);
	const f = mock(t, html);
	await downloadPNG(f.root, "../../模拟");
	const xml = await f.blobs[0].text();
	const doc = new f.win.DOMParser().parseFromString(xml, "image/svg+xml");
	assert.equal(doc.querySelector("parsererror,img,[onload],[onerror],script"), null);
	assert.ok(doc.documentElement.textContent?.includes("</pre>"));
	const id = doc.querySelector("clipPath")?.id;
	assert.ok(id);
	assert.equal(doc.querySelector("[clip-path^=url]")?.getAttribute("clip-path"), `url(#${id})`);
	assert.equal(f.blobs[1].type, "image/png");
	assert.deepEqual(f.names, [".._.._模拟.png"]);
});
test("巨幅画布限制边长和总像素；去除事件与自定义属性", async (t) => {
	for (const dims of ["100000 100000", "90000 200"]) {
		const f = mock(
			t,
			`<svg viewBox="0 0 ${dims}" onclick="bad()"><rect data-secret="hidden" onmouseover="bad()"/></svg>`,
		);
		await downloadPNG(f.root, " ");
		const [w, h] = f.sizes[0];
		assert.ok(w <= 8192 && h <= 8192 && w * h <= 16000000);
		assert.doesNotMatch(await f.blobs[0].text(), /bad|hidden/);
		assert.deepEqual(f.names, ["图表.png"]);
	}
});
test("拒绝嵌套动态内容和外部引用，未生成 Blob", async (t) => {
	for (const fragment of [
		"<foreignObject/>",
		"<animate/>",
		'<g xlink:href="#q"/>',
		'<path stroke="UrL(//example.invalid/x)"/>',
		'<rect fill="url(data:image/svg+xml,x)"/>',
	]) {
		const f = mock(t, `<svg width="10" height="10"><g>${fragment}</g></svg>`);
		await assert.rejects(downloadPNG(f.root, "x"), /外/);
		assert.equal(f.blobs.length, 0);
	}
});
test("编码失败不下载且释放 SVG", async (t) => {
	const f = mock(t, '<svg width="10" height="10"/>');
	f.win.HTMLCanvasElement.prototype.toBlob = (cb) => cb(null);
	await assert.rejects(downloadPNG(f.root, "x"), /编码失败/);
	assert.deepEqual(f.names, []);
	assert.deepEqual(f.released, ["blob:1"]);
});
test("下载中断清除链接并释放两个 Blob", async (t) => {
	const f = mock(t, '<svg width="10" height="10"/>');
	f.win.HTMLAnchorElement.prototype.click = () => {
		throw Error("中断");
	};
	await assert.rejects(downloadPNG(f.root, "x"), /中断/);
	assert.equal(f.root.querySelector("a"), null);
	assert.deepEqual(f.released.sort(), ["blob:1", "blob:2"]);
});
