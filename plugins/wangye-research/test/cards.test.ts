import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("指标、进度边界与只读内容", async (t) => {
	const dir = await mkdtemp(join(import.meta.dirname, ".cards-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const outfile = join(dir, "cards.mjs");
	await build({
		entryPoints: [join(import.meta.dirname, "../cards.tsx")],
		bundle: true,
		format: "esm",
		packages: "external",
		loader: { ".module.css": "local-css" },
		jsx: "automatic",
		outfile,
	});
	const { Cards, NoteView }: typeof import("../cards.tsx") = await import(pathToFileURL(outfile).href);
	const html = renderToStaticMarkup(
		createElement(Cards, {
			blocks: [
				{ kind: "metric", title: "误差", value: 0, unit: "ms", note: "首轮" },
				{ kind: "progress", title: "训练", current: 4, total: 8 },
				{ kind: "progress", title: "训练", current: 11, total: 8 },
				{ kind: "progress", title: "采样", current: 0, total: 0 },
			],
		}),
	);
	assert.match(html, /误差.*>0<.*ms.*首轮/);
	assert.match(html, /50%.*value="0.5".*100%.*value="1".*待定/);
	assert.doesNotMatch(html, /NaN|Infinity/);
	const render = (kind: "text" | "log" | "formula", text: string) =>
		renderToStaticMarkup(createElement(NoteView, { block: { kind, text, title: "外层标题" } }));
	assert.match(render("log", "a\n  b"), /<pre[^>]*>a\n {2}b<\/pre>/);
	assert.match(render("text", "<img>"), /&lt;img&gt;/);
	const formula = render("formula", "\\[ x^2 \\]");
	assert.match(formula, /data-tex="\$\$x\^2\$\$"/);
	assert.doesNotMatch(formula, /外层标题/);
});
