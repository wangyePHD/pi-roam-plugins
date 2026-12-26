import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";

test("项目记忆跨会话共享，其他项目不可读取或修改", () => {
	const db = empty();
	const a = { session: "a", project: "one", worker: false };
	const b = { ...a, session: "b" };
	const c = { ...a, session: "c", project: "two" };
	const text = "项目代号松林";
	const [item] = execute(db, a, { op: "save", scope: "project", text }).items;
	assert.ok(item);
	assert.ok(execute(db, a, { op: "save", scope: "session", text }).items.length);
	for (const op of ["list", "search", "recall"] as const) {
		for (const worker of [false, true]) {
			for (const place of [b, c]) {
				const result = execute(db, { ...place, worker }, { op, text });
				assert.equal(result.error, undefined);
				assert.deepEqual(
					result.items.map((i) => i.id),
					place === b ? [item.id] : [],
				);
			}
		}
	}
	const update = { op: "update" as const, id: item.id, revision: item.revision, text: "项目代号青竹" };
	assert.ok(execute(db, c, update).error);
	assert.equal(execute(db, b, update).error, undefined);
	assert.equal(execute(db, a, { op: "list", scope: "project" }).items[0]?.text, update.text);
});
