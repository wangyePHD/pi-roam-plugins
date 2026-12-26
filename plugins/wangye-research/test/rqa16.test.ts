import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { validate } from "../validate.ts";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const modules = ["cards", "matrix", "panel", "plot", "table"];
const css = (name: string) => read(`${name}.module.css`);
for (const name of modules)
	test(`${name} 深浅色均从 Pi 主题取色`, () => {
		for (const token of ["text-primary", "text-secondary", "background-canvas"])
			assert.ok(css(name).includes(`var(--semantic-color-${token}`), token);
	});
test("窄容器下收缩、换行或局部滚动", () => {
	for (const name of modules) assert.match(css(name), /min-width:\s*0;/);
	assert.match(css("panel"), /container-type:\s*inline-size/);
	assert.match(css("panel"), /@container\s*\(max-width:\s*380px\)/);
	for (const name of ["table", "matrix", "panel"]) assert.match(css(name), /overflow:\s*auto/);
	assert.match(css("cards"), /minmax\(min\(100%,/);
	assert.match(css("plot"), /flex-wrap:\s*wrap/);
});
test("CSP 静态检查：无内联样式、脚本、HTML 注入或远程 CSS", () => {
	for (const name of [...modules, "web", "source"])
		assert.doesNotMatch(
			read(`${name}.tsx`),
			/\bstyle\s*=|\.style\b|<(?:style|script)\b|dangerouslySetInnerHTML|\.innerHTML|\beval\(|createElement\(["']script|import\(["']https?:/i,
			name,
		);
	for (const name of modules) assert.doesNotMatch(css(name), /@import|url\s*\(/i, name);
});
test("媒体只接收本地相对路径并使用 Blob URL", () => {
	for (const [kind, path] of [
		["image", "https://example.invalid/a.png"],
		["pdf", "//example.invalid/a.pdf"],
		["image", "a.svg"],
		["pdf", "javascript:a.pdf"],
		["image", "data:image/png,a.png"],
		["feed", "../a.csv"],
	])
		assert.throws(() => validate([{ kind, title: "样本", path, ...(kind === "feed" ? { view: "table" } : {}) }]));
	const source = read("source.tsx");
	assert.match(source, /URL.createObjectURL\(data.blob\)/);
	assert.match(source, /redirect:\s*"error"/);
	assert.doesNotMatch(source, /(?:src|href)=\{block.path/);
});
test("恶意标题、标签、单元格及公式在 SSR 中作为文本或属性转义", async (t) => {
	const dir = await mkdtemp(join(import.meta.dirname, ".rqa16-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outfile = join(dir, "views.mjs");
	await build({
		stdin: {
			contents: modules
				.filter((n) => n !== "panel")
				.map((n) => `export * from './${n}.tsx';`)
				.join("\n"),
			resolveDir: root,
		},
		bundle: true,
		format: "esm",
		packages: "external",
		loader: { ".module.css": "local-css" },
		jsx: "automatic",
		outfile,
	});
	const {
		Cards,
		NoteView,
		GridTable,
		MatrixPlot,
		Plot,
	}: typeof import("../cards.tsx") &
		typeof import("../table.tsx") &
		typeof import("../matrix.tsx") &
		typeof import("../plot.tsx") = await import(pathToFileURL(outfile).href);
	const title = '恶意"><script>alert(1)</script><img src=x onerror=alert(1)>';
	const samples = [
		h(Cards, { blocks: [{ kind: "metric", title, value: title }] }),
		...(["text", "log", "formula"] as const).map((kind) => h(NoteView, { block: { kind, title, text: title } })),
		h(GridTable, { block: { kind: "table", title, columns: [title], rows: [[title]] } }),
		h(MatrixPlot, { block: { kind: "heatmap", title, values: [[1]], rows: [title] } }),
		h(Plot, { block: { kind: "line", title, series: [{ name: title, points: [[0, 1]] }] } }),
	];
	for (const sample of samples) {
		const html = render(sample);
		assert.match(html, /恶意/);
		assert.match(html, /&lt;script&gt;/);
		assert.doesNotMatch(html, /<(?:script|img|style)\b|\sstyle=/i);
	}
});
