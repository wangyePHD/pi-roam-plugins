import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { Readable } from "node:stream";
import { type TestContext, test } from "node:test";
import { summarizeLocal } from "../local.ts";

const turns = [
	{ question: "决定采用蓝杉数据库", answer: "已经了解数据库选择" },
	{ question: "索引迁移进度如何", answer: "索引迁移已经完成" },
];
const decision = { turn: 1, kind: "决策", text: "项目采用蓝杉数据库", evidence: "采用蓝杉数据库" };
const progress = { turn: 2, kind: "进展", text: turns[1].answer, evidence: turns[1].answer };
const response = {
	model: "qwen3:1.7b",
	done: true,
	done_reason: "stop",
	prompt_eval_count: 234,
	eval_count: 99,
	message: { content: JSON.stringify({ facts: [] }) },
};
function mockChat(t: TestContext) {
	const calls: { opts: http.RequestOptions; body: string }[] = [];
	const stub = { statusCode: 200, raw: JSON.stringify(response), calls };
	t.mock.method(http, "request", (opts: http.RequestOptions) => {
		const req = new EventEmitter();
		return Object.assign(req, {
			end(body: string) {
				calls.push({ opts, body });
				const res = Readable.from([Buffer.from(stub.raw)]);
				req.emit("response", Object.assign(res, { statusCode: stub.statusCode }));
			},
		});
	});
	return stub;
}

test("one direct structured local chat; evidence cannot move across turns", async (t) => {
	const stub = mockChat(t);
	const facts = [decision, decision, progress, { ...decision, turn: 2, kind: "待办" }, { ...progress, kind: "约定" }];
	stub.raw = JSON.stringify({ ...response, message: { content: JSON.stringify({ facts }) } });
	assert.deepEqual(await summarizeLocal(turns, new AbortController().signal), {
		facts: ["决策：项目采用蓝杉数据库", "进展：索引迁移已经完成"],
		prompt: 234,
		output: 99,
	});
	assert.equal(stub.calls.length, 1);
	const { opts, body } = stub.calls[0];
	assert.equal(opts.hostname, "127.0.0.1");
	assert.equal(opts.port, 11434);
	assert.equal(opts.path, "/api/chat");
	assert.equal(opts.method, "POST");
	assert.equal(opts.agent, false);
	const data = JSON.parse(body);
	assert.equal(data.model, "qwen3:1.7b");
	assert.equal(data.stream, false);
	assert.equal(data.think, false);
	assert.deepEqual(data.format.properties.facts.items.required, ["turn", "kind", "text", "evidence"]);
	assert.deepEqual(
		JSON.parse(data.messages[1].content),
		turns.map((v, i) => ({ turn: i + 1, ...v })),
	);
});

test("abort, privacy and batch limits stop before transport", async (t) => {
	const stub = mockChat(t);
	await assert.rejects(summarizeLocal(turns, AbortSignal.abort()));
	const signal = new AbortController().signal;
	await assert.rejects(summarizeLocal([...turns, ...turns, ...turns], signal));
	await assert.rejects(summarizeLocal([{ question: "不要保存任何内容", answer: "已收到" }], signal));
	assert.equal(stub.calls.length, 0);
});

test("no redirects, retries, oversized responses or partial completions", async (t) => {
	const stub = mockChat(t);
	const run = () => summarizeLocal(turns, new AbortController().signal);
	stub.statusCode = 307;
	await assert.rejects(run());
	stub.statusCode = 200;
	stub.raw += " ".repeat(65536);
	await assert.rejects(run());
	stub.raw = JSON.stringify({ ...response, done_reason: "length" });
	await assert.rejects(run());
	stub.raw = JSON.stringify({ ...response, model: "other" });
	await assert.rejects(run());
	stub.raw = JSON.stringify({ ...response, message: { content: "bad" } });
	await assert.rejects(run());
	assert.equal(stub.calls.length, 5);
});
