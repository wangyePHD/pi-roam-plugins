import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { execute } from "../engine.ts";
import { loadVault, persist } from "../journal.ts";
import { syncRepo } from "../sync.ts";
import type { Command } from "../types.ts";

function run(root: string, command: Command) {
	const before = loadVault(root),
		after = structuredClone(before);
	const result = execute(after, { session: "test", project: "fixture", worker: false }, command);
	assert.equal(result.error, undefined);
	persist(root, before, after);
	return result.items;
}
for (const first of ["A", "B"])
	test(`A 遗忘优先于 B 离线更新（${first} 先同步）`, async (t) => {
		const base = mkdtempSync(join(tmpdir(), "v3qa3-"));
		t.after(() => rmSync(base, { recursive: true, force: true }));
		const testRemote = join(base, "remote.git"),
			a = join(base, "a"),
			b = join(base, "b");
		execFileSync("git", ["init", "--bare", "-b", "main", testRemote], {
			cwd: base,
			env: {
				PATH: process.env.PATH,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_ALLOW_PROTOCOL: "file",
			},
		});
		const sync = (root: string) => syncRepo(root, { testRemote });
		const texts = ["项目采用蓝框架", "项目采用红框架", "项目采用绿框架"];
		const [original] = run(a, { op: "save", scope: "project", text: texts[0] });
		await sync(a);
		await sync(b);
		assert.deepEqual(loadVault(b).rows[0].current, original);
		const { id, revision } = original;
		run(a, { op: "forget", id, revision });
		assert.deepEqual(loadVault(a).rows, []);
		run(b, { op: "update", id, revision, text: texts[1] });
		run(b, { op: "update", id, revision: revision + 1, text: texts[2] });
		assert.equal(loadVault(b).rows[0].current.text, texts[2]);
		const [x, y] = first === "A" ? [a, b] : [b, a];
		await sync(x);
		await sync(y);
		await sync(x);
		for (const root of [a, b, join(base, "fresh")]) {
			await sync(root);
			assert.deepEqual(loadVault(root).rows, []);
			for (const text of texts) assert.deepEqual(run(root, { op: "capture", text }), []);
			assert.deepEqual(loadVault(root).rows, []);
		}
	});
