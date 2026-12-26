import assert from "node:assert/strict";
import test from "node:test";
import { empty, execute } from "../engine.ts";
import type { Command } from "../types.ts";

const worker = { session: "qa11", project: "demo", worker: true };
function fixture() {
	const db = empty();
	const [item] = execute(db, worker, { op: "save", scope: "session", text: "示例内容" }).items;
	assert.equal(item.scope, "session");
	return { db, item };
}

test("worker cannot administer, inspect history or save outside explicit session", () => {
	const {
		db,
		item: { id, revision },
	} = fixture();
	const before = structuredClone(db);
	const commands: Command[] = [
		{ op: "settings", enabled: false },
		{ op: "settings" },
		{ op: "history", id },
		{ op: "forget", id, revision },
		{ op: "update", id, revision, archived: true, text: "修改" },
		{ op: "save", text: "默认" },
		{ op: "save", scope: "global", text: "全局" },
		{ op: "save", scope: "project", text: "项目" },
	];
	for (const c of commands) {
		assert.deepEqual(execute(db, worker, c), { enabled: true, items: [], error: "不允许此操作" });
		assert.deepEqual(db, before);
	}
});

test("malformed worker commands neither disclose nor mutate memory", () => {
	const { db } = fixture();
	const before = structuredClone(db);
	for (const raw of [
		null,
		undefined,
		false,
		42,
		"list",
		[],
		{},
		{ op: ["list"] },
		{ op: "unknown" },
		{ op: "list", scope: null },
		{ op: "search", text: {} },
		{ op: "recall", text: [] },
		{ op: "capture", text: 42 },
		{ op: "list", archived: 1 },
		{ op: "list", enabled: "true" },
		{ op: "list", scope: "other" },
		...[undefined, null, false, "  ", "x".repeat(801)].map((text) => ({ op: "save", scope: "session", text })),
		{ op: "save", scope: "session", text: "示例二", pinned: "false" },
	]) {
		const result = execute(db, worker, raw as Command);
		assert.ok(result.error, JSON.stringify(raw));
		assert.deepEqual(result.items, []);
		assert.deepEqual(db, before);
	}
});

test("disabled worker cannot read, write or re-enable memory", () => {
	const { db } = fixture();
	execute(db, { ...worker, worker: false }, { op: "settings", enabled: false });
	const before = structuredClone(db);
	for (const op of ["list", "search", "recall", "save", "capture", "settings"] as const) {
		assert.deepEqual(execute(db, worker, { op, scope: "session", text: "示例", enabled: true }), {
			enabled: false,
			items: [],
		});
		assert.deepEqual(db, before);
	}
});
