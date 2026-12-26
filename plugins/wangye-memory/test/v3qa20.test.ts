import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { empty, execute } from "../engine.ts";
import { persist } from "../journal.ts";
import { syncRepo } from "../sync.ts";

test("100 条离线事件单次提交，第二目录完整补拉且不回推", async (t) => {
	const base = mkdtempSync(resolve(tmpdir(), "memory-v3qa20-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const testRemote = join(base, "vault.git"),
		a = join(base, "a"),
		b = join(base, "b");
	function git(...args: string[]) {
		return execFileSync("git", args, {
			cwd: base,
			encoding: "utf8",
			env: {
				PATH: process.env.PATH,
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_ALLOW_PROTOCOL: "file",
			},
		}).trim();
	}
	git("init", "--bare", "-b", "main", testRemote);
	const remote = (...args: string[]) => git("-C", testRemote, ...args);
	const expected = new Map<string, Buffer>();
	const start = performance.now();
	for (let i = 0; i <= 100; i++) {
		const db = empty();
		const { items } = execute(
			db,
			{ session: "s", project: "p", worker: false },
			{ op: "save", scope: i === 100 ? "session" : "global", text: `synthetic offline record ${i}` },
		);
		persist(a, empty(), db);
		if (i < 100) {
			const path = `events/${items[0].id}.md`;
			expected.set(path, readFileSync(join(a, path)));
		}
	}
	assert.equal(expected.size, 100);
	writeFileSync(join(a, "events", "notes.md"), "private");
	writeFileSync(join(a, "local.txt"), "private");
	assert.equal(remote("for-each-ref"), "");
	const push = performance.now();
	await syncRepo(a, { testRemote });
	const pushed = performance.now();
	assert.equal(remote("rev-list", "--count", "main"), "1");
	assert.deepEqual(remote("ls-tree", "-r", "--name-only", "main").split("\n"), [...expected.keys()].sort());
	const tip = remote("rev-parse", "main");
	const pull = performance.now();
	await syncRepo(b, { testRemote });
	const done = performance.now();
	t.diagnostic(
		`offline ${Math.round(push - start)} ms; push ${Math.round(pushed - push)} ms; pull ${Math.round(done - pull)} ms`,
	);
	assert.equal(remote("rev-parse", "main"), tip);
	assert.equal(git("-C", b, "rev-parse", "HEAD"), tip);
	for (const [path, bytes] of expected) assert.deepEqual(readFileSync(join(b, path)), bytes, path);
});
