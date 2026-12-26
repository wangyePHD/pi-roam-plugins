import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFeed } from "../feed.ts";

test("CSV 表头、科学计数、缺值和半写入短行", () => {
	const result = parseFeed(
		'\uFEFF"步数","训练,损失",备注,验证\r\n0,".2",测试,\r\n1,,a,-3e-2\r\n,10,,10\r\n2,1',
		"line",
		"实验",
	);
	assert.equal(result.kind, "line");
	assert.equal(result.xLabel, "步数");
	assert.deepEqual(result.series, [
		{ name: "训练,损失", points: [[0, 0.2]] },
		{ name: "验证", points: [[1, -0.03]] },
	]);
});

test("TSV 引号、换行和未闭合尾行", () => {
	assert.deepEqual(parseFeed('\n编号\t备注\n1\t"a,b\t""c""\nd"\n2\t"e', "table", "记录"), {
		kind: "table",
		title: "记录",
		columns: ["编号", "备注"],
		rows: [[1, 'a,b\t"c"\nd']],
	});
});

test("JSONL 按键对齐、跳过半行，保留完好末行", () => {
	const data = '  {"x":0,"y":2}\n{"z":3,"y":null,"x":1}\n{"y":5,"x":2}';
	const result = parseFeed(data, "scatter", "");
	assert.equal(result.kind, "scatter");
	assert.deepEqual(result.series, [
		{
			name: "y",
			points: [
				[0, 2],
				[2, 5],
			],
		},
		{ name: "z", points: [[1, 3]] },
	]);
	assert.deepEqual(parseFeed(`${data}\n{"x":`, "table", ""), {
		kind: "table",
		title: "",
		columns: ["x", "y", "z"],
		rows: [
			[0, 2, ""],
			[1, "", 3],
			[2, 5, ""],
		],
	});
});

test("无表头 CSV 和 JSONL 数组保留首行；单列用行号", () => {
	for (const data of ["0,2\n1,4", "[0,2]\n[1,4]", "v\n2\n4"]) {
		const result = parseFeed(data, "bar", "");
		assert.equal(result.kind, "bar");
		assert.deepEqual(result.series[0].points, [
			[0, 2],
			[1, 4],
		]);
	}
});

test("16 系列共不超过两万点，保留端点、尖峰与谷底并维持输入顺序", () => {
	const data = Array.from({ length: 10000 }, (_, i) =>
		[i, ...Array(18).fill(i === 431 ? 999 : i === 432 ? -999 : i % 7)].join(","),
	).join("\n");
	const result = parseFeed(data, "line", "");
	assert.equal(result.kind, "line");
	assert.equal(result.series.length, 16);
	assert.ok(result.series.reduce((n, s) => n + s.points.length, 0) <= 20000);
	for (const { points } of result.series) {
		assert.equal(points[0][0], 0);
		assert.equal(points.at(-1)?.[0], 9999);
		assert.ok(points.some(([x, y]) => x === 431 && y === 999));
		assert.ok(points.some(([x, y]) => x === 432 && y === -999));
		assert.ok(points.every(([x], i) => !i || points[i - 1][0] < x));
	}
});

test("表格和日志保留尾部", () => {
	const data = Array.from({ length: 5010 }, (_, i) => `${i}${",1".repeat(65)}`).join("\n");
	const result = parseFeed(data, "table", "");
	assert.equal(result.kind, "table");
	assert.equal(result.columns.length, 64);
	assert.equal(result.rows.length, 5000);
	assert.ok(result.rows.every((row, i) => row.length === 64 && row[0] === i + 10));
	assert.deepEqual(parseFeed(data, "log", "日志"), { kind: "log", title: "日志", text: data.slice(-65536) });
});
