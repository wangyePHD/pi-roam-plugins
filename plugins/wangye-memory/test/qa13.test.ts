import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";

const solo = { session: "s", project: null, worker: false };
const a = { ...solo, project: "a" };
const b = { ...solo, project: "b" };
const text = "项目使用 SQLite";

test("无项目时显式项目保存失败，自动捕获降级且不共享", () => {
	const db = empty();
	assert.ok(execute(db, solo, { op: "save", scope: "project", text }).error);
	assert.equal(db.rows.length, 0);
	const [item] = execute(db, { ...solo, worker: true }, { op: "capture", text }).items;
	assert.equal(item.scope, "session");
	assert.deepEqual(execute(db, { ...solo, session: "other" }, { op: "recall" }).items, []);
	assert.deepEqual(execute(db, a, { op: "list" }).items, [item]);
	assert.deepEqual(execute(db, { ...a, session: "other" }, { op: "list" }).items, []);
});

test("迁移保留会话与全局，旧项目记忆不可读写，设置独立", () => {
	const db = empty();
	const [old] = execute(db, a, { op: "capture", text }).items;
	assert.equal(old.scope, "project");
	for (const scope of ["global", "session"] as const) {
		assert.equal(execute(db, a, { op: "save", scope, text: scope }).items.length, 1);
	}
	execute(db, a, { op: "settings", enabled: false });
	for (const place of [solo, b]) {
		const result = execute(db, { ...place, worker: true }, { op: "recall", text });
		assert.equal(result.enabled, true);
		assert.deepEqual(result.items, [], "unrelated memories are not automatically injected");
		assert.deepEqual(
			execute(db, { ...place, worker: true }, { op: "list" })
				.items.map((i) => i.scope)
				.sort(),
			["global", "session"],
		);
		assert.deepEqual(execute(db, place, { op: "search", scope: "project", text }).items, []);
		for (const op of ["history", "update", "forget"] as const) {
			assert.ok(execute(db, place, { op, id: old.id, revision: old.revision, text: "改写" }).error);
		}
	}
	const [fresh] = execute(db, b, { op: "capture", text }).items;
	assert.equal(fresh.scope, "project");
	assert.notEqual(fresh.id, old.id);
	const back = execute(db, a, { op: "list", scope: "project" });
	assert.equal(back.enabled, false);
	assert.deepEqual(back.items, [old]);
});
