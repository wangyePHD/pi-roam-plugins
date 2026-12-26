import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";

for (const op of ["history", "update", "forget"] as const) {
	test(`跨项目已知 ID 和版本仍不能 ${op}`, () => {
		const db = empty();
		const a = { project: "A", session: "a1", worker: false };
		const b = { project: "B", session: "b1", worker: false };
		const [first] = execute(db, a, { op: "save", scope: "project", text: "旧名称" }).items;
		assert.ok(first);
		const { id } = first;
		const [current] = execute(db, a, { op: "update", id, revision: first.revision, text: "新名称" }).items;
		assert.ok(current);
		assert.equal(execute(db, a, { op: "history", id }).items.length, 2);
		const before = structuredClone(db);
		const cmd = { op, id, revision: current.revision, ...(op === "update" ? { text: "越权修改" } : {}) };
		const denied = execute(db, b, cmd);
		assert.ok(denied.error);
		assert.deepEqual(denied.items, []);
		assert.deepEqual(denied, execute(db, b, { ...cmd, id: crypto.randomUUID() }));
		assert.deepEqual(db, before);
		assert.equal(execute(db, { ...a, session: "a2" }, cmd).error, undefined);
	});
}
