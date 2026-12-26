import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { build } from "esbuild";

const dir = await mkdtemp(join(tmpdir(), "grid-"));
after(() => rm(dir, { recursive: true, force: true }));
const outfile = join(dir, "grid.mjs");
await build({
	entryPoints: ["table.tsx"],
	bundle: true,
	format: "esm",
	outfile,
	jsx: "automatic",
	define: { "process.env.NODE_ENV": '"production"' },
});
const { chartCSV, selectRows, csvText, latexText }: typeof import("../table.tsx") = await import(outfile);

test("排序保留原始行序，筛选不区分大小写", () => {
	const rows = [
		["A10", -2],
		["a2", -10],
		["b", ""],
	];
	assert.deepEqual(selectRows(rows, " A ", { column: 0, direction: 1 }), [rows[1], rows[0]]);
	assert.deepEqual(selectRows(rows, "", { column: 1, direction: 1 }), [rows[1], rows[0], rows[2]]);
	assert.deepEqual(selectRows(rows, "", { column: 1, direction: -1 }), [rows[0], rows[1], rows[2]]);
	assert.equal(rows[0][0], "A10");
});
test("CSV 正确引用字段，区分公式和负数", () => {
	assert.equal(
		csvText(
			["=x", "值"],
			[
				['a,"b"\nc', -2],
				[" \t+1", "@x"],
			],
		),
		`\uFEFF"'=x","值"\r\n"a,""b""\nc","-2"\r\n"' \t+1","'@x"\r\n`,
	);
});
test("LaTeX 的标题和单元格均作为文字", () => {
	const result = latexText(["%_&"], [["\\input{file}"], ["^^5c"]]);
	assert.ok(result.includes("\\%\\_\\&"));
	assert.ok(result.includes("\\textbackslash{}input\\{file\\}"));
	assert.ok(!result.includes("^^"));
});
test("跨系列导出按横轴关联标签，保留误差和空值", () => {
	const csv = chartCSV({
		kind: "line",
		title: "测试",
		labels: ["甲", "乙"],
		series: [
			{ name: "=A", points: [[20, 4, 0.1]] },
			{ name: "B", points: [[10, 5]] },
		],
	});
	assert.ok(csv.includes(`"'=A","20","4","0.1","乙"`));
	assert.ok(csv.includes(`"B","10","5","","甲"`));
});
