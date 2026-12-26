import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildSync } from "esbuild";
import type { Chart, Point } from "../types.ts";

const dir = mkdtempSync(join(tmpdir(), "research-rqa6-"));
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
const max = Number.MAX_VALUE,
	tiny = Number.MIN_VALUE;
for (const kind of ["line", "bar", "scatter"] as const) {
	function check(points: Point[], labels?: string[]) {
		const html = render({ kind, title: "边界", series: [{ name: "测量", points }], labels });
		assert.doesNotMatch(html, /NaN|Infinity|undefined/);
		assert.match(html, /<clipPath/);
		return html;
	}
	for (const v of [max, tiny, 1e-300, 1e300])
		test(`${kind} 正负极值及误差棒 ${v}`, () => {
			const html = check([
				[-v, -v, v],
				[0, 0, v],
				[v, v, v],
			]);
			const bars = [...html.matchAll(/M([\d.]+),([\d.]+)V([\d.]+)M/g)];
			assert.equal(bars.length, 3);
			for (const [, x, hi, lo] of bars) {
				assert.ok(+x >= 3 && +x <= 537);
				assert.ok(+hi >= 16 && +hi < +lo && +lo <= 233);
			}
		});
	test(`${kind} 重复横坐标保留三条记录`, () => {
		const html = check(
			[
				[2, -1],
				[2, 0],
				[2, 1],
			],
			["同组"],
		);
		assert.equal(html.match(/同组/g)?.length, 1);
		assert.equal(html.match(kind === "bar" ? /Z/g : /h\.01/g)?.length, 3);
		if (kind === "line") assert.match(html, /d="M[\d.,]+L[\d.,]+L[\d.,]+"/);
	});
	test(`${kind} 首末标注、转义及截断`, () => {
		const html = check(
			[
				[0, 1],
				[2, 2],
			],
			["<首>&", "跳过", "一二三四五六七"],
		);
		assert.match(html, /&lt;首&gt;&amp;/);
		assert.doesNotMatch(html, /跳过/);
		assert.match(html, /一二三四五…/);
	});
	test(`${kind} 无效数值不得污染路径`, () => {
		const html = check([
			[1, 2, Infinity],
			[NaN, 1],
			[2, Infinity],
			[3, 2, NaN],
		]);
		assert.doesNotMatch(html, /h6M/);
	});
}
test("分类标注截断不拆分代理对", () => {
	const html = render({
		kind: "scatter",
		title: "标注",
		series: [{ name: "甲", points: [[0, 1]] }],
		labels: ["一二三四📊样本"],
	});
	assert.equal(/[\uD800-\uDFFF]/u.test(html), false);
});
