import assert from "node:assert/strict";
import { test } from "node:test";
import { extract } from "../extract.ts";

for (const input of [
	"我偏好中文回复。请不要保存。",
	"请别记下这些。\n我偏好中文回复。",
	"Don't remember this. I prefer short answers.",
	"Do not save this. I prefer short answers.",
]) {
	test(`明确拒绝记忆：${input}`, () => assert.deepEqual(extract(input), []));
}

for (const text of [
	"本轮不要使用缓存",
	"我希望仅在本次对话用英文",
	"我希望仅在这次对话用英文",
	"我希望仅在本次会话用英文",
	"我希望仅在这场对话中用英文",
	"I prefer short answers for this chat only",
]) {
	test(`临时约束：${text}`, () => assert.deepEqual(extract(text), [{ scope: "session", text }]));
}

test("否定偏好不等于拒绝保存", () => {
	assert.deepEqual(extract("我不喜欢弹窗"), [{ scope: "project", text: "我不喜欢弹窗" }]);
});
