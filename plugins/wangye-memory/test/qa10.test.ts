import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute, type Place } from "../engine.ts";
import type { Command } from "../types.ts";

test("项目开关覆盖三层记忆，同项目共享，不影响其他项目", () => {
	const db = empty();
	const owner = { session: "s1", project: "p1", worker: false };
	const worker = { ...owner, worker: true };
	const sibling = { ...worker, session: "s2" };
	const other = { ...worker, session: "s3", project: "p2" };
	const scopes = ["global", "project", "session"] as const;
	for (const scope of scopes) {
		assert.equal(execute(db, owner, { op: "save", scope, text: `青竹代号 ${scope}`, pinned: true }).items.length, 1);
	}
	const recall = (p: Place) =>
		execute(db, p, { op: "recall" })
			.items.map((i) => i.scope)
			.sort();
	assert.deepEqual(recall(worker), scopes);
	assert.deepEqual(recall(sibling), ["global", "project"]);
	assert.ok(execute(db, worker, { op: "settings", enabled: false }).error);
	assert.equal(execute(db, owner, { op: "settings", enabled: false }).enabled, false);
	const snapshot = structuredClone(db);
	const capture: Command = { op: "capture", text: "我偏好简体中文回答" };
	const commands: Command[] = [
		{ op: "list" },
		{ op: "search", text: "青竹代号" },
		{ op: "recall" },
		capture,
		{ op: "save", scope: "session", text: "测试写入" },
		{ op: "settings", enabled: true },
	];
	for (const p of [worker, sibling])
		for (const command of commands) {
			const result = execute(db, p, command);
			assert.equal(result.enabled, false);
			assert.deepEqual(result.items, []);
		}
	assert.deepEqual(recall(owner), []);
	assert.deepEqual(execute(db, owner, capture).items, []);
	assert.equal(execute(db, owner, { op: "list" }).items.length, 3);
	assert.deepEqual(recall(other), ["global"]);
	assert.deepEqual(db, snapshot);
	assert.equal(execute(db, { ...sibling, worker: false }, { op: "settings", enabled: true }).enabled, true);
	assert.deepEqual(recall(worker), scopes);
	assert.deepEqual(recall(sibling), ["global", "project"]);
	assert.equal(execute(db, worker, capture).items.length, 1);
});
