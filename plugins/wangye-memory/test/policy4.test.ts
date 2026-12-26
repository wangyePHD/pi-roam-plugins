import assert from "node:assert/strict";
import { test } from "node:test";
import { conflicts, describe, quality } from "../policy.ts";
import type { Item } from "../types.ts";

function item(text: string, id = text): Item {
	return { id, text, source: "test", scope: "project", updated: 1, pinned: false, archived: false, revision: 1 };
}
const neutral = { yes: 0, no: 0 };
test("普通记忆中性，可信度独立，价值平滑有界", () => {
	const i = item("喜欢咖啡");
	assert.equal(quality(i), 1);
	assert.equal(quality(i, neutral), 1);
	assert.ok(quality(i, { ...neutral, origin: "local" }) < 1);
	assert.ok(quality(i, { ...neutral, confirmed: true }) > 1);
	assert.ok(quality(i, { yes: 1, no: 0 }) > 1 && quality(i, { yes: 1, no: 0 }) < 1.1);
	assert.ok(quality(i, { yes: 0, no: 1000 }) > 0.59 && quality(i, { yes: 0, no: 1 }) < 1);
	assert.equal(quality(i, { ...neutral, replacedBy: "b" }), 0);
});
test("时效与实验衰减，未来日期不增权", () => {
	const temp = item("临时使用代理"),
		exp = item("实验结果：准确率 90%");
	const now = 30 * 86400000;
	assert.equal(quality(temp, neutral, 0), 1);
	assert.ok(quality(temp, neutral, now) < quality(exp, neutral, now));
	assert.ok(quality(exp, neutral, now) < 1);
	assert.match(describe(exp, { yes: 2, no: 0, confirmed: true }), /价值偏高.*已确认.*实验/);
});
test("仅提示同一作用域、明确同键异值，无副作用", () => {
	const a = item("默认模型：GPT-5。", "a"),
		b = item("默认模型是 Qwen", "b");
	const items = [a, item("default model = gpt-5"), { ...b, scope: "session" as const }, { ...b, archived: true }, b];
	const copy = structuredClone(items);
	assert.deepEqual(conflicts(items), [{ a: "a", b: "b", reason: "默认模型取值不同" }]);
	assert.deepEqual(items, copy);
	assert.equal(
		conflicts(
			["项目采用蓝杉框架", "项目采用红框架", "请用中文回复", "回复语言：英文", "默认用英语回答"].map((t) => item(t)),
		).length,
		2,
	);
});
test("不推测多义、问句、条件、不同框架层次；限制冲突数", () => {
	assert.deepEqual(
		conflicts(
			[
				"默认模型是 A",
				"默认模型是 B？",
				"默认模型不是 C",
				"如果默认模型是 D",
				"前端框架: React",
				"后端框架: Django",
				"项目采用蓝和红框架",
				"用中文回复",
				"请用中文或英文回复",
			].map((t) => item(t)),
		),
		[],
	);
	assert.equal(conflicts(Array.from({ length: 1000 }, (_, n) => item(`默认模型: m${n}`))).length, 64);
});
