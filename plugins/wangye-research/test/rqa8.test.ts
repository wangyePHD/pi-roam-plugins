import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { after, test } from "node:test";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Table } from "../types.ts";

const dir = await mkdtemp(join(import.meta.dirname, ".rqa8-"));
after(() => rm(dir, { recursive: true, force: true }));
const outfile = join(dir, "grid.mjs");
await build({
	entryPoints: [join(import.meta.dirname, "../table.tsx")],
	bundle: true,
	packages: "external",
	format: "esm",
	jsx: "automatic",
	outfile,
});
const { GridTable, selectRows, csvText, latexText, chartCSV }: typeof import("../table.tsx") = await import(outfile);
const block: Table = { kind: "table", title: "实验", columns: ["组", "值"], rows: [] };

test("混合类型稳定排序，缺值双向置后", () => {
	const rows = [
		["a", 2],
		["b", "x10"],
		["c", ""],
		["d", -3],
		["e", 2],
		["f", "x2"],
	];
	const ids = (direction: 1 | -1) =>
		selectRows(rows, "", { direction, column: 1 })
			.map((r) => r[0])
			.join("");
	assert.equal(ids(1), "daefbc");
	assert.equal(ids(-1), "bfaedc");
	assert.equal(rows.flatMap((r) => r[0]).join(""), "abcdef");
});
test("CSV 表头与正文均防隐形前缀、全角公式", () => {
	for (const prefix of ["=", "+", "-", "@", "＝", "＋", "－", "＠", "\t", "\r", "\n"]) {
		const cell = ` \u200b\uFEFF${prefix}1`;
		assert.equal(csvText([cell], [[cell]]), `\uFEFF"'${cell}"\r\n"'${cell}"\r\n`);
	}
});
test("CSV 引号和换行不能逃逸字段，负数保留", () => {
	assert.equal(csvText(["甲", "乙"], [['",=1\r\n"', -0.25]]), `\uFEFF"甲","乙"\r\n""",=1\r\n""","-0.25"\r\n`);
});
test("LaTeX 特殊字符、控制字符与伪结束命令", () => {
	const cell = "\\end{tabular}\n$&#%_^~\t";
	const line = String.raw`\textbackslash{}end\{tabular\} \$\&\#\%\_\textasciicircum{}\textasciitilde{}  \\`;
	assert.deepEqual(latexText([cell], [[cell]]).split("\n"), [
		"\\begin{tabular}{l}",
		"\\hline",
		line,
		"\\hline",
		line,
		"\\hline",
		"\\end{tabular}",
		"",
	]);
});
test("稀疏图表保留零误差并防标签注入", () => {
	assert.equal(
		chartCSV({
			kind: "bar",
			title: "",
			labels: ["甲", "乙", "=丙"],
			series: [{ name: "@组", points: [[2, -1, 0]] }],
		}),
		`\uFEFF"系列","x","y","误差","标签"\r\n"'@组","2","-1","0","'=丙"\r\n`,
	);
});
test("零行禁用两种导出，缺列显示占位", () => {
	const render = (columns: string[]) =>
		renderToStaticMarkup(createElement(GridTable, { block: { ...block, columns } }));
	const html = render(block.columns);
	assert.match(html, /暂无数据/);
	assert.equal(html.match(/<button[^>]*disabled/g)?.length, 2);
	assert.match(render([]), /暂无列/);
	assert.equal(csvText(block.columns, []), '\uFEFF"组","值"\r\n');
});
test("实际点击：筛选、升序、跨页导出及无匹配状态", async (t) => {
	const { JSDOM } = createRequire(import.meta.url)("jsdom");
	const win: Window & typeof globalThis = new JSDOM("<main></main>").window;
	const doc = win.document;
	Object.assign(globalThis, { window: win, document: doc });
	t.after(async () => {
		await new Promise<void>((resolve) => setImmediate(resolve));
		win.close();
		Reflect.deleteProperty(globalThis, "window");
		Reflect.deleteProperty(globalThis, "document");
	});
	const { createRoot } = await import("react-dom/client");
	const { flushSync } = await import("react-dom");
	const root = createRoot(doc.querySelector("main") as HTMLElement);
	const rows = Array.from({ length: 15 }, (_, i) => ["Alpha", i]);
	flushSync(() =>
		root.render(createElement(GridTable, { block: { ...block, rows: [["beta", -1], ...rows.toReversed()] } })),
	);
	const input = doc.querySelector("input") as HTMLInputElement;
	function search(value: string) {
		flushSync(() => {
			Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set?.call(input, value);
			input.dispatchEvent(new win.Event("input", { bubbles: true }));
		});
	}
	search(" ALP ");
	flushSync(() => doc.querySelectorAll<HTMLButtonElement>("th button")[1].click());
	assert.equal(doc.querySelector("tbody td:nth-child(2)")?.textContent, "0");
	assert.ok(doc.querySelectorAll("tbody tr").length < rows.length);
	const names: string[] = [];
	const blobs: Blob[] = [];
	t.mock.method(win.HTMLAnchorElement.prototype, "click", function (this: HTMLAnchorElement) {
		names.push(this.download);
	});
	t.mock.method(URL, "createObjectURL", (blob: Blob) => {
		blobs.push(blob);
		return "blob:synthetic";
	});
	const timer = t.mock.method(globalThis, "setTimeout", () => 0);
	const buttons = doc.querySelectorAll<HTMLButtonElement>('button[title^="导出"]');
	for (const b of buttons) b.click();
	timer.mock.restore();
	assert.deepEqual(names, ["实验.csv", "实验.tex"]);
	assert.equal(doc.querySelector("a"), null);
	assert.deepEqual(
		new Uint8Array(await blobs[0].arrayBuffer()),
		new TextEncoder().encode(csvText(block.columns, rows)),
	);
	assert.equal(await blobs[1].text(), latexText(block.columns, rows));
	search("不存在");
	assert.match(doc.body.textContent ?? "", /没有匹配/);
	assert.ok(Array.from(buttons).every((b) => b.disabled));
	root.unmount();
});
