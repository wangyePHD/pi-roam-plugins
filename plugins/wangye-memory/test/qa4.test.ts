import assert from "node:assert/strict";
import test from "node:test";
import { empty, execute } from "../engine.ts";
import type { Command } from "../types.ts";

for (const scope of ["session", "project", "global"] as const) {
	test(`archive, query and restore ${scope}`, () => {
		const db = empty();
		const place = { session: "qa4", project: "fixture", worker: false };
		function run(c: Command, worker = false) {
			const r = execute(db, { ...place, worker }, c);
			assert.equal(r.error, undefined);
			return r.items;
		}
		const [original] = run({ op: "save", scope, pinned: true, text: "redis alpha" });
		const [active] = run({ op: "save", scope, text: "redis beta" });
		const id = original.id;
		const [archived] = run({ op: "update", id, revision: 1, archived: true });
		assert.deepEqual(archived, { ...original, updated: archived.updated, revision: 2, archived: true });
		const query = { op: "search", text: "redis" } as const;
		assert.deepEqual(run({ ...query, archived: true }), [archived]);
		assert.deepEqual(run({ ...query, archived: true }, true), [active]);
		assert.ok(execute(db, place, { op: "update", id, revision: 1, archived: false }).error);
		for (const worker of [true, false]) {
			assert.deepEqual(run(query, worker), [active]);
			assert.deepEqual(run({ op: "recall", text: "redis alpha" }, worker), [active]);
		}
		const [restored] = run({ op: "update", id, revision: 2, archived: false });
		assert.deepEqual(restored, { ...original, updated: restored.updated, revision: 3 });
		assert.deepEqual(run({ ...query, archived: true }), []);
		assert.deepEqual(run({ op: "history", id }), [restored, archived, original]);
		for (const worker of [true, false]) {
			assert.deepEqual(run({ ...query, text: "alpha" }, worker), [restored]);
			assert.deepEqual(run({ op: "recall", text: "redis beta" }, worker), [restored, active]);
		}
	});
}
