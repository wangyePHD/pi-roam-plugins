import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync, transformSync } from "esbuild";
import { act, type ComponentType, createElement } from "react";
import type { Media } from "../types.ts";
import { validate } from "../validate.ts";

const require = createRequire(import.meta.url);
const code = transformSync(readFileSync(new URL("../source.tsx", import.meta.url), "utf8"), {
	loader: "tsx",
	format: "cjs",
	jsx: "automatic",
}).code;
const ui = buildSync({
	entryPoints: [join(import.meta.dirname, "../media.tsx")],
	bundle: true,
	write: false,
	outdir: "out",
	external: ["react", "./pdf-engine.ts"],
	jsx: "automatic",
	format: "cjs",
	loader: { ".module.css": "local-css" },
}).outputFiles.find((f) => f.path.endsWith(".js"))!.text;
const image: Media = { title: "图", kind: "image", path: "图 集/甲 #1.JPG", caption: "合成图片" };
const pdf: Media = { title: "论文", kind: "pdf", path: "附件/乙.PDF", page: 8 };
async function fixture(t: TestContext) {
	const folder = mkdtempSync(join(tmpdir(), "rqa15-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const win: Window & typeof globalThis = new (require("jsdom").JSDOM)("<main></main>", { pretendToBeVisual: true })
		.window;
	const doc = win.document;
	Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(doc.querySelector("main") as HTMLElement);
	const revoked: string[] = [];
	const blobs: Blob[] = [];
	const downloads: { path: string; lasts: string }[] = [];
	const requests: RequestInit[] = [];
	const state = { response: async () => new Response("sample") };
	const files = {
		info: async () => ({ kind: "file", size: 6, modified: 1 }),
		download: async (d: (typeof downloads)[number]) => {
			downloads.push({ ...d });
			return { url: "mock:once" };
		},
	};
	const overlap = async (fn: (ctx: object) => Promise<unknown>) => ({ kind: "done", value: await fn({}) });
	const pi = {
		useThings: () => ({ kind: "ready", rows: [{ from: null }] }),
		idOf: () => 1,
		useThing: () => ({ kind: "ready", held: { data: { location: { machine: "mock", folder: `${folder}///` } } } }),
		useHeld: () => ({ kind: "ready", held: { plain: files } }),
		useAction: () => ({ overlap }),
		withAbortSignal: () => ({}),
	};
	const views = { exports: {} };
	runInNewContext(ui, {
		module: views,
		window: win,
		document: doc,
		AbortController: win.AbortController,
		require: (s: string) =>
			s === "./pdf-engine.ts"
				? {
						openPDF: () => ({
							destroy: async () => {},
							promise: Promise.resolve({
								numPages: 10,
								getPage: async () => ({
									getViewport: () => ({ width: 100, height: 200 }),
									render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
									cleanup: () => true,
								}),
							}),
						}),
					}
				: require(s),
	});
	const mod = { exports: {} as { Source: ComponentType<{ block: Media }> } };
	runInNewContext(code, {
		module: mod,
		require: (s: string) => (s.startsWith("react") ? require(s) : s === "./media.tsx" ? views.exports : pi),
		window: win,
		document: doc,
		AbortController,
		AbortSignal,
		Blob,
		clearTimeout,
		fetch: (url: string, opt: RequestInit) => {
			assert.equal(url, "mock:once");
			requests.push(opt);
			return state.response();
		},
		URL: {
			createObjectURL: (b: Blob) => `blob:mock${blobs.push(b)}`,
			revokeObjectURL: (v: string) => revoked.push(v),
		},
	});
	t.after(async () => {
		await act(async () => root.unmount());
		win.close();
		for (const k of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) Reflect.deleteProperty(globalThis, k);
	});
	const render = async (block?: Media) => {
		if (block) validate([block]);
		await act(async () => root.render(block ? createElement(mod.exports.Source, { block }) : null));
	};
	const refresh = async () => {
		act(() => doc.querySelector("button")?.click());
		await act(async () => {
			await new Promise<void>((r) => setImmediate(r));
		});
	};
	return { doc, folder, revoked, blobs, downloads, requests, state, render, refresh };
}
for (const block of [image, pdf]) {
	test(`${block.kind} 路径与页码`, () => {
		for (const path of ["/", "../", "x/../", "file://", "C:\\", "https://", "x\0"])
			assert.throws(() => validate([{ ...block, path: path + block.path }]));
		for (const page of [0, -1, 1.1, "1", Infinity]) assert.throws(() => validate([{ ...block, page }]));
	});
	test(`${block.kind} 一次性下载、重读、卸载`, async (t) => {
		const f = await fixture(t);
		await f.render(block);
		assert.deepEqual(f.downloads, [{ path: join(f.folder, block.path), lasts: "once" }]);
		assert.equal(f.requests[0].redirect, "error");
		assert.equal(f.requests[0].cache, "no-store");
		assert.equal(f.blobs[0].type, block === pdf ? "application/pdf" : "image/jpeg");
		assert.equal(await f.blobs[0].text(), "sample");
		assert.equal(f.doc.querySelector("a")?.download, block.path.split("/").at(-1));
		assert.equal(f.doc.querySelector("a")?.getAttribute("href"), "blob:mock1");
		if (block === pdf) assert.equal(f.doc.querySelector<HTMLInputElement>('input[aria-label="页码"]')?.value, "8");
		else {
			const img = f.doc.querySelector("img");
			assert.equal(img?.alt, block.title);
			assert.equal(img.closest("[data-reader]")?.getAttribute("data-reader"), "image");
			assert.ok(f.doc.querySelector('input[aria-label="缩放比例"]'));
		}
		await f.refresh();

		assert.deepEqual(f.revoked, ["blob:mock1"]);
		assert.equal(f.doc.querySelector("a")?.getAttribute("href"), "blob:mock2");
		await f.render();
		assert.deepEqual(f.revoked, ["blob:mock1", "blob:mock2"]);
	});
	test(`${block.kind} HTTP 失败不提供下载`, async (t) => {
		const f = await fixture(t);
		f.state.response = async () => new Response("private", { status: 403 });
		await f.render(block);
		assert.equal(f.doc.querySelector("a"), null);
		assert.match(f.doc.body.textContent ?? "", /读取失败/);
		assert.equal(f.blobs.length, 0);
	});
}
test("切换媒体中止前次下载，迟到结果不覆盖新页面", async (t) => {
	const f = await fixture(t);
	let finish!: (r: Response) => void;
	f.state.response = () =>
		new Promise((r) => {
			finish = r;
		});
	await f.render(image);
	f.state.response = async () => new Response("pdf");
	await f.render(pdf);
	assert.equal(f.requests[0].signal?.aborted, true);
	await act(async () => finish(new Response("late")));
	assert.equal(f.blobs.length, 1);
	assert.equal(await f.blobs[0].text(), "pdf");
	assert.ok(f.doc.querySelector('[data-reader="pdf"] canvas'));
});
for (const block of [image, pdf])
	test(`${block.kind} 重读失败后下载链接不应引用已释放的 blob`, async (t) => {
		const f = await fixture(t);
		await f.render(block);
		f.state.response = async () => new Response(null, { status: 404 });
		await f.refresh();

		const link = f.doc.querySelector("a");
		assert.ok(!link || !f.revoked.includes(link.getAttribute("href") ?? ""));
	});
