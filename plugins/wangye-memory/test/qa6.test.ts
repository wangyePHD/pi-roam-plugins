import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";
import type { Command } from "../types.ts";

const old = "我偏好简体中文回答";
const edited = "我偏好英文回答";
function fixture() {
	const db = empty();
	function run(c: Command) {
		const result = execute(db, { session: "qa6", project: "p6", worker: ["capture", "recall"].includes(c.op) }, c);
		assert.equal(result.error, undefined);
		return result.items;
	}
	const capture = (text: string) => run({ op: "capture", text: `${text}。` });
	const [item] = capture(old);
	assert.equal(item?.text, old);
	return { run, capture, item };
}

test("遗忘后重复回填不会恢复记忆", () => {
	const { run, capture, item } = fixture();
	run({ op: "forget", id: item.id, revision: item.revision });
	for (let i = 0; i < 5; i++) assert.deepEqual(capture(old), []);
	assert.deepEqual(run({ op: "list" }), []);
	assert.equal(capture(edited)[0]?.text, edited);
});

test("编辑后回填仅保留新版，遗忘后两版均不恢复", () => {
	const { run, capture, item } = fixture();
	const [next] = run({ op: "update", id: item.id, revision: item.revision, text: edited });
	assert.equal(next?.text, edited);
	for (let i = 0; i < 5; i++) assert.deepEqual(capture(old), []);
	assert.deepEqual(run({ op: "list" }), [next]);
	assert.deepEqual(run({ op: "recall", text: old }), [next]);
	run({ op: "forget", id: next.id, revision: next.revision });
	for (const text of [old, edited, old, edited]) assert.deepEqual(capture(text), []);
	assert.deepEqual(run({ op: "list" }), []);
});
