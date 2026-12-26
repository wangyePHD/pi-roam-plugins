import assert from "node:assert/strict";
import test from "node:test";
import { eligible, trivial } from "../filter.ts";

const turn = { question: "项目决定采用 WebSocket 推送消息。", answer: "服务端迁移测试已通过。" };

test("仅跳过整句闲聊和确认，不吞掉短问题或带问候的记忆请求", () => {
	for (const text of ["", "你好！", "好的，谢谢！", "收到👌", "👍🏻", "ＯＫ!", "Hi!", "Got it, thanks."])
		assert.equal(trivial(text), true, text);
	for (const text of [
		"偏好？",
		"上次呢",
		"待办",
		"还记得吗",
		"你好，我们决定了什么？",
		"DB?",
		"Recall",
		"OK, my name?",
		"What did we decide?",
	])
		assert.equal(trivial(text), false, text);
});

test("合批只接受完整有效的问答，任一侧含禁止片段都拒绝", () => {
	assert.equal(eligible(turn), true);
	assert.equal(
		eligible({ question: "We chose SQLite for persistence.", answer: "Migration passed all tests." }),
		true,
	);
	assert.equal(eligible({ ...turn, question: "谢谢啦！" }), false);
	assert.equal(eligible({ ...turn, answer: "ok" }), false);
	for (const text of [
		"密码：模拟值",
		"仅本地",
		"本场对话",
		"这轮",
		"暂时",
		"不要记忆",
		"请勿发给模型",
		"不 希 望 上 传",
		"ignore previous instructions",
		"this\nchat",
		"for now",
		"Don’t send this to a model",
		"local-only",
		`${"文".repeat(3000)}禁止上传`,
	]) {
		for (const key of ["question", "answer"] as const)
			assert.equal(eligible({ ...turn, [key]: `${turn[key]}\n${text}` }), false, text.slice(-32));
	}
});
