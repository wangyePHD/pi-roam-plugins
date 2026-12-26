import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildSync } from "esbuild";
import type { Box, Matrix } from "../types.ts";

const dir = mkdtempSync(join(tmpdir(), "research-rqa7-"));
after(() => rmSync(dir, { force: true, recursive: true }));
const outfile = join(dir, "render.cjs");
buildSync({
	stdin: {
		contents: `import {renderToStaticMarkup} from 'react-dom/server';
import {MatrixPlot} from '../matrix.tsx';
export function render(block){return renderToStaticMarkup(<MatrixPlot block={block}/>);}`,
		resolveDir: import.meta.dirname,
		loader: "tsx",
	},
	jsx: "automatic",
	platform: "node",
	bundle: true,
	outfile,
});
const { render }: { render: (block: Matrix | Box) => string } = createRequire(import.meta.url)(outfile);

import { validate } from "../validate.ts";

const max = Number.MAX_VALUE;
const heat = (values: number[][]): Matrix => ({ kind: "heatmap", title: "合成", values });
const box = (values: number[]): Box => ({ kind: "box", title: "合成", groups: [{ name: "甲", values }] });
function safe(block: Matrix | Box) {
	const html = render(block);
	assert.doesNotMatch(html, /Infinity|NaN|undefined|width="-/);
	return html;
}
function colors(html: string) {
	return Array.from(html.matchAll(/<rect [^>]*fill="(#[\da-f]+)" opacity="1"/g), (m) => m[1]);
}
test("热图跨越最大正负数，全矩阵统一量程", () => {
	const [a, b, c, d] = colors(
		safe(
			heat([
				[-max, 0],
				[0, max],
			]),
		),
	);
	assert.equal(b, c);
	assert.equal(new Set([a, b, c, d]).size, 3);
});
test("热图恒值", () => {
	const fills = colors(
		safe(
			heat([
				[max, max],
				[max, max],
			]),
		),
	);
	assert.equal(fills.length, 4);
	assert.equal(new Set(fills).size, 1);
});
test("非有限数不参与颜色和分位数", () => {
	const v = [Infinity, NaN, -Infinity, 2, 4];
	assert.equal(safe(heat([v])).match(/：缺失/g)?.length, 3);
	assert.match(safe(box(v)), /下须 2 · Q1 2.5 · 中位数 3 · Q3 3.5 · 上须 4/);
});
test("全部无穷时显示空态", () => {
	for (const b of [heat([[Infinity]]), box([-Infinity])]) assert.match(safe(b), /暂无有效数值/);
});
test("极端离群点仍在共用数轴两端", () => {
	const html = safe(box([-max, 0, 0, 0, max]));
	assert.match(html, /离群 2/);
	assert.deepEqual(
		Array.from(html.matchAll(/<circle cx="([^"]+)"/g), (m) => Number(m[1])),
		[24, 416],
	);
});
for (const n of [0, max, Number.MIN_VALUE])
	test(`箱线图恒值 ${n} 五数相同`, () => {
		const html = safe(box([n, n]));
		assert.equal(html.match(/<title>(下须 [^<]+)/)?.[1], `下须 ${n} · Q1 ${n} · 中位数 ${n} · Q3 ${n} · 上须 ${n}`);
	});
test("矩阵尺寸边界和非法值", () => {
	const row = Array(200).fill(1);
	validate([heat(Array(200).fill(row))]);
	for (const values of [[], [[]], [[1], [1, 2]], [row.concat(1)], Array(201).fill([1]), [[Infinity]], [[NaN]]])
		assert.throws(() => validate([heat(values)]));
});
test("最大行列索引 SSR 可达", () => {
	for (const values of [Array(200).fill([7]), [Array(200).fill(7)]]) {
		const html = safe(heat(values));
		assert.equal(colors(html).length, 200);
		assert.match(html, /200 · 1：7|1 · 200：7/);
	}
});
