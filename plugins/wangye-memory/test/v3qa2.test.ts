import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { execute } from "../engine.ts";
import { loadVault, persist } from "../journal.ts";
import { syncRepo } from "../sync.ts";
import type { Command } from "../types.ts";

function git(cwd: string, ...args: string[]) {
	return execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args], {
		cwd,
		encoding: "utf8",
		env: {
			PATH: process.env.PATH,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_ALLOW_PROTOCOL: "file",
		},
	}).trim();
}
function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "local-sync-test-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const remote = join(base, "remote.git"),
		a = join(base, "a"),
		b = join(base, "b");
	git(base, "init", "--bare", "-b", "main", remote);
	return { a, b, remote, sync: (path: string) => syncRepo(path, { testRemote: remote }) };
}
function commit(path: string) {
	git(path, "add", "-A");
	git(path, "commit", "-qm", "test");
}
function run(root: string, c: Command) {
	const before = loadVault(root),
		after = structuredClone(before);
	const result = execute(after, { session: "s1", project: "repo-a", worker: false }, c);
	assert.equal(result.error, undefined);
	persist(root, before, after);
	return result.items[0];
}

test("两机从同一版本离线独立提交，再同步保留两版冲突", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	const { id, revision } = run(a, { op: "save", scope: "global", text: "原文" });
	await sync(a);
	await sync(b);
	for (const [root, text] of [
		[a, "Alpha"],
		[b, "Beta"],
	] as const) {
		run(root, { op: "update", id, revision, text });
		commit(root);
	}
	assert.equal(git(a, "rev-parse", "HEAD^"), git(b, "rev-parse", "HEAD^"));
	assert.notEqual(git(a, "rev-parse", "HEAD"), git(b, "rev-parse", "HEAD"));
	await sync(a);
	await sync(b);
	await sync(a);
	const rows = loadVault(a).rows;
	assert.deepEqual(rows.map((r) => r.current.text).sort(), ["Alpha", "Beta"]);
	assert.notEqual(rows[0].current.id, rows[1].current.id);
	assert.deepEqual(loadVault(b).rows, rows);
	const fresh = join(remote, "..", "fresh");
	await sync(fresh);
	assert.deepEqual(loadVault(fresh).rows, rows);
});
