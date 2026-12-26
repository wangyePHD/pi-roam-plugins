import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { execute } from "../engine.ts";
import { loadVault, persist } from "../journal.ts";

test("100 项目共 1000 条记忆：单次批量持久化、重放及跨会话隔离", (t) => {
	const root = mkdtempSync(join(tmpdir(), "v3qa6-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const before = loadVault(root),
		after = structuredClone(before);
	const projects = Array.from({ length: 100 }, (_, p) => `repo-${p}`);
	const notes = (project: string) => Array.from({ length: 10 }, (_, i) => `${project} 项目约定 ${i}`);
	const start = performance.now();
	for (const project of projects)
		for (const text of notes(project)) {
			const r = execute(
				after,
				{ project, session: "writer", worker: false },
				{ op: "save", scope: "project", text },
			);
			assert.equal(r.error, undefined);
		}
	assert.equal(after.rows.length, 1000);
	const built = performance.now();
	persist(root, before, after);
	const saved = performance.now();
	const db = loadVault(root);
	const loaded = performance.now();
	assert.equal(db.rows.length, 1000);
	for (const project of projects) {
		const r = execute(db, { project, session: "reader", worker: false }, { op: "list" });
		assert.equal(r.error, undefined);
		assert.deepEqual(r.items.map((i) => i.text).sort(), notes(project));
	}
	t.diagnostic(
		`构建 ${(built - start).toFixed(1)} ms，persist ${(saved - built).toFixed(1)} ms，重放 ${(loaded - saved).toFixed(1)} ms，隔离验证 ${(performance.now() - loaded).toFixed(1)} ms`,
	);
});
