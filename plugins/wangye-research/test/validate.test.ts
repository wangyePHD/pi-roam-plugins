import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "../validate.ts";

const title = "实验";
const note = { title, kind: "text", text: "记录" };
const series = {
	name: "甲",
	points: [
		[0, 1],
		[2, 3, 4],
	],
};
const line = { title, kind: "line", series: [series] };
const heat = {
	title,
	kind: "heatmap",
	values: [
		[0, 1],
		[2, 3],
	],
};
const table = { title, kind: "table", columns: ["x", "y"], rows: [[1, "甲"]] };
const feed = { title, kind: "feed", view: "table", path: "数据/a.csv" };
const progress = { title, kind: "progress", current: 0, total: 1 };
function reject(...values: unknown[]) {
	for (const value of values) assert.throws(() => validate([value]), /第 1 个区块/);
}

test("覆盖全部区块及可选字段", () => {
	validate([]);
	validate([
		note,
		{ ...note, kind: "log" },
		{ ...note, kind: "formula" },
		line,
		{ ...line, kind: "scatter", xLabel: "x", yLabel: "y" },
		{ ...line, kind: "bar", labels: ["a", "b"] },
		heat,
		{ ...heat, columns: ["a", "b"], rows: ["c", "d"] },
		table,
		{ title, kind: "box", groups: [{ name: "组", values: [1, 2] }] },
		{ title, kind: "metric", value: "正常", unit: "%", note: "" },
		progress,
		{ title, kind: "pdf", path: "./图表/A.PDF", page: 1, caption: "图" },
		feed,
	]);
	validate(["png", "jpg", "JPEG", "webp", "gif"].map((ext) => ({ title, kind: "image", path: `图.${ext}` })));
});

test("拒绝未知字段、非法对象、缺项、超长字符串和过多区块", () => {
	validate(Array(48).fill(note));
	validate([{ ...note, text: "a".repeat(65536) }]);
	for (const value of [null, {}, Array(1), Array(49).fill(note)]) assert.throws(() => validate(value));
	reject(
		null,
		{},
		[],
		{ ...note, title: " " },
		{ ...note, text: "a".repeat(65537) },
		{ ...note, extra: 1 },
		{ ...note, kind: "html" },
		{ ...line, series: [{ ...series, extra: 1 }] },
		{ ...progress, note: undefined },
	);
});

test("有限数、元组和进度范围", () => {
	for (const value of [Infinity, -Infinity, NaN, null, true])
		reject(
			{ ...line, series: [{ ...series, points: [[0, 1, value]] }] },
			{ ...heat, values: [[value]] },
			{ title, kind: "metric", value },
			{ ...progress, current: value },
			{ ...table, rows: [[value, "甲"]] },
			{ title, kind: "box", groups: [{ name: "甲", values: [value] }] },
		);
	for (const point of [[1], [1, 2, 3, 4], Array(2)]) reject({ ...line, series: [{ ...series, points: [point] }] });
	reject({ ...progress, total: 0 }, { ...progress, current: -1 }, { ...progress, current: 2 });
});

test("图表上限与矩阵表格维度", () => {
	const full = { ...series, points: Array(20000).fill([0, 1]) };
	const values = Array(200).fill(Array(200).fill(0));
	const columns = Array(64).fill("列");
	validate([
		{ ...line, series: Array(16).fill(series) },
		{ ...line, series: [full] },
		{ ...heat, values },
		{ ...table, columns, rows: Array(5000).fill(columns) },
	]);
	reject(
		{ ...line, series: Array(17).fill(series) },
		{ ...line, series: [full, series] },
		{ ...heat, values: [...values, values[0]] },
		{ ...heat, values: [[1], [1, 2]] },
		{ ...heat, rows: ["一"] },
		{ ...heat, values: [Array(201).fill(0)] },
		{ ...table, rows: [[1]] },
		{ ...table, rows: Array(5001).fill([1, 2]) },
		{ ...table, columns: [...columns, "列"], rows: [] },
	);
});

test("媒体、数据源路径与分页", () => {
	const pdf = { title, kind: "pdf", path: "a.pdf" };
	for (const prefix of ["/", "../", "a/../", "a\\", "file:", "https://", "C:/", "\u0000", "\n", "\u007f"])
		reject({ ...pdf, path: `${prefix}a.pdf` }, { ...feed, path: `${prefix}a.csv` });
	reject(
		{ ...pdf, page: 0 },
		{ ...pdf, page: 1.2 },
		{ ...pdf, path: "x.png" },
		{ ...pdf, kind: "image" },
		{ ...pdf, kind: "image", path: "x.svg" },
		{ ...feed, path: "a.json" },
	);
});

test("数据源视图与刷新间隔", () => {
	validate(
		["line", "bar", "scatter", "table", "log"].map((view, i) => ({
			...feed,
			view,
			path: `a.${["CSV", "tsv", "jsonl", "log", "txt"][i]}`,
			seconds: i ? 3600 : 3,
		})),
	);
	reject(
		{ ...feed, view: "box" },
		{ ...feed, caption: "x" },
		...[2, 3601, 3.5, NaN, "3"].map((seconds) => ({ ...feed, seconds })),
	);
});
