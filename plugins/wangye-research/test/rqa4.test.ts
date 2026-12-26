import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ResearchStore } from "../store.ts";
import { validate } from "../validate.ts";

const title = "合成";
const note = { kind: "text", title, text: "" };
const chart = (points: unknown) => ({ kind: "line", title, series: [{ name: "甲", points }] });
function rejects(...blocks: unknown[]) {
	for (const b of blocks) assert.throws(() => validate([note, b]), /第 2 个区块/);
}

test("逐字段变异：必填字段不可缺失、隐式转换或替换为容器", () => {
	for (const sample of [
		note,
		chart([[0, 1]]),
		{ kind: "progress", title, current: 0, total: 1 },
		{ kind: "feed", title, view: "line", path: "a.csv" },
	]) {
		validate([sample]);
		for (const key of Object.keys(sample)) {
			const copy: Record<string, unknown> = { ...sample };
			delete copy[key];
			rejects(copy);
			for (const v of [null, undefined, false, 1n, {}, [], Symbol(), () => 0]) rejects({ ...sample, [key]: v });
		}
	}
});

test("空看板与空表合法，空对象、空组、空矩阵不合法", () => {
	validate([]);
	validate([{ kind: "table", title, columns: ["a"], rows: [] }]);
	rejects(
		{},
		[],
		{ ...note, title: "\u3000\t" },
		chart([]),
		chart([[]]),
		{ kind: "box", title, groups: [{ name: "a", values: [] }] },
		{ kind: "heatmap", title, values: [[]] },
	);
});

test("畸形对象、隐藏字段、符号键和原型同名键", () => {
	validate([Object.assign(Object.create(null), note)]);
	rejects(Object.create(note), Object.defineProperty({ ...note }, "hidden", { value: 1 }), { ...note, [Symbol()]: 1 });
	for (const key of ["id", "revision", "constructor", "toString", "__proto__"])
		rejects({ ...note, [key]: null }, chart([Object.defineProperty([1, 2], key, { value: 1, enumerable: true })]));
});

test("读取前拒绝访问器和用多余属性掩盖的缺项", () => {
	let calls = 0;
	const d = {
		enumerable: true,
		get() {
			calls++;
			return 1;
		},
	};
	rejects(
		Object.defineProperty({ ...note }, "text", d),
		chart([Object.defineProperty([0, 1], 1, d)]),
		chart([Object.assign(Array(2), { 0: 1, extra: 2 })]),
	);
	assert.equal(calls, 0);
});

test("非有限数及 JSON 指数溢出不能进入数值字段", () => {
	validate([chart([[Number.MIN_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE]])]);
	for (const n of [NaN, Infinity, -Infinity, JSON.parse("1e400")])
		rejects(
			chart([[n, 1]]),
			chart([[1, n]]),
			chart([[1, 2, n]]),
			{ kind: "metric", title, value: n },
			{ kind: "progress", title, current: 0, total: n },
			{ kind: "pdf", title, path: "a.pdf", page: n },
			{ kind: "feed", title, path: "a.csv", view: "bar", seconds: n },
		);
});

test("主键边界、冲突、空追加和空替换失败后快照不变", (t) => {
	const home = mkdtempSync(join(tmpdir(), "rqa4-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const store = new ResearchStore(home);
	const session = "sample";
	const id = `0${"a".repeat(61)}_-`;
	const put = { op: "put" as const, id, title, blocks: [] };
	const state = store.run(session, put);
	for (const bad of [id, `${id}a`, "", "_abc", "-a", "a.b", "a\n", "中文"])
		assert.throws(() => store.run(session, { ...put, id: bad }));
	for (const op of ["append", "patch"] as const)
		assert.throws(() => store.run(session, { op, id, revision: 1, index: 0, blocks: [] }), /不能为空/);
	assert.deepEqual(store.run(session, { op: "read", id }), state);
});

test("自定义数组原型不能跳过元素校验", () => {
	const malformed = Object.setPrototypeOf([null], { forEach: () => undefined });
	assert.throws(() => validate(malformed));
});
