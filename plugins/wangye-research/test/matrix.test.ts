import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildSync } from "esbuild";
import type { Box, Matrix } from "../types.ts";

const dir = mkdtempSync(join(tmpdir(), "research-matrix-"));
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

test("heat cells show exact row, column and value; missing and flat data remain safe", () => {
	const html = render({
		kind: "heatmap",
		title: "样本",
		columns: ["甲", "乙"],
		rows: ["A", "B"],
		values: [[1.23456, 2], [0]],
	});
	assert.match(html, /A · 甲：1\.23456/);
	assert.match(html, /B · 乙：缺失/);
	assert.match(html, /fill="#fae980"/);
	assert.match(html, /fill="#302758"/);
	assert.doesNotMatch(render({ kind: "heatmap", title: "", values: [[3, 3]] }), /NaN|Infinity/);
});
test("Tukey whiskers exclude repeated outliers while the true maximum is preserved", () => {
	const values = [90, 90, 2, 2, 2, 2, 2, 2, 2];
	const html = render({
		kind: "box",
		title: "样本",
		groups: [
			{ name: "甲", values },
			{ name: "乙", values: [1, 2, 3, 4] },
		],
	});
	assert.match(html, /离群 2/);
	assert.match(html, /上须 2/);
	assert.match(html, /离群值：90/);
	assert.match(html, /<title>90<\/title>90/);
	assert.match(html, /Q1 1\.75 · 中位数 2\.5 · Q3 3\.25/);
	assert.equal(values[0], 90);
});
test("empty and single point groups", () => {
	assert.match(render({ kind: "box", title: "", groups: [] }), /暂无有效数值/);
	assert.doesNotMatch(render({ kind: "box", title: "", groups: [{ name: "甲", values: [42] }] }), /NaN|Infinity/);
});
