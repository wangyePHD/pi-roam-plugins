import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildSync } from "esbuild";
import type { Chart, Point } from "../types.ts";

const dir = mkdtempSync(join(tmpdir(), "research-plot-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const outfile = join(dir, "plot.cjs");
buildSync({
	stdin: {
		contents: `import {renderToStaticMarkup} from 'react-dom/server';import {Plot} from '../plot.tsx'; export const render=block=>renderToStaticMarkup(<Plot block={block}/>);`,
		loader: "tsx",
		resolveDir: import.meta.dirname,
	},
	jsx: "automatic",
	bundle: true,
	platform: "node",
	outfile,
});
const { render }: { render: (block: Chart) => string } = createRequire(import.meta.url)(outfile);
const line: Chart = {
	kind: "line",
	title: "样本",
	xLabel: "温度",
	yLabel: "响应",
	series: [
		{
			name: "甲",
			points: [
				[0, -1, 1],
				[1, NaN],
				[2, 2],
			],
		},
	],
};
test("折线断点、误差棒和轴标题", () => {
	const html = render(line);
	assert.match(html, /温度/);
	assert.match(html, /响应/);
	assert.match(html, /d="M[\d.,]+M[\d.,]+"/);
	assert.match(html, /h6M/);
	assert.doesNotMatch(html, /NaN|Infinity/);
});
test("分组柱以零为基准，正负数据并列", () => {
	const html = render({
		...line,
		kind: "bar",
		labels: ["对照"],
		series: [
			{ name: "甲", points: [[0, -2]] },
			{ name: "乙", points: [[0, 3]] },
		],
	});
	assert.match(html, /对照/);
	const bars = [...html.matchAll(/d="M([\d.]+),([\d.]+)V([\d.]+)H/g)];
	assert.equal(bars.length, 2);
	assert.equal(bars[0][2], bars[1][2]);
	assert.ok(+bars[0][1] < +bars[1][1]);
	assert.ok(+bars[0][3] > +bars[0][2] && +bars[1][3] < +bars[1][2]);
});
test("空值和极值", () => {
	assert.match(render({ ...line, series: [] }), /暂无有效数据/);
	for (const v of [0, Number.MAX_VALUE, Number.MIN_VALUE])
		assert.doesNotMatch(
			render({
				...line,
				series: [
					{
						name: "组",
						points: [
							[v, v, v],
							[-v, -v],
						],
					},
				],
			}),
			/NaN|Infinity/,
		);
});
test("五千散点合并为固定数量的路径", () => {
	const points = Array.from({ length: 5000 }, (_, i): Point => [i, Math.sin(i)]);
	const html = render({ ...line, kind: "scatter", series: [{ name: "组", points }] });
	assert.equal(html.match(/h\.01/g)?.length, 5000);
	assert.equal(html.match(/<path/g)?.length, 3);
});
