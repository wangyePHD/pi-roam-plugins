import assert from "node:assert/strict";
import test from "node:test";
import { paneCursor } from "../pane.ts";

function status(version: number, updated: number, active = "a") {
	return JSON.stringify({ version, updated, active });
}

test("历史不弹出，后续写入只打开一次，切换会话后重新建立基线", () => {
	const poll = paneCursor(100);
	assert.equal(poll(status(3, 80)), false);
	assert.equal(poll(status(4, 101)), true);
	assert.equal(poll(status(4, 101)), false);
	assert.equal(poll(status(3, 80)), false);
	assert.equal(poll(status(4, 101)), false);
	assert.equal(poll(status(5, 101, "b")), true);
	assert.equal(paneCursor(102)(status(5, 101, "b")), false);
});
test("首次请求前或请求中完成的写入不会漏掉", () => {
	const poll = paneCursor(100);
	assert.equal(poll("invalid"), false);
	assert.equal(poll('{"error":"busy"}'), false);
	assert.equal(poll(status(1, 100)), true);
	assert.equal(poll(status(1, 100)), false);
});
test("空状态不打开，首次写入和清空后再写入都打开", () => {
	const poll = paneCursor(100);
	assert.equal(poll(status(0, 0, "")), false);
	assert.equal(poll(status(1, 101)), true);
	assert.equal(poll(status(2, 102, "")), false);
	assert.equal(poll(status(3, 103)), true);
});
