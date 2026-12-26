import assert from "node:assert/strict";
import cp, { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { empty, execute } from "../engine.ts";
import { persist } from "../journal.ts";

test("three concurrent writers retry rejected non-fast-forward pushes and converge", async (t) => {
	const base = mkdtempSync(join(tmpdir(), "memory-race-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const remote = join(base, "remote.git");
	const roots = ["a", "b", "c"].map((x) => join(base, x));
	function git(cwd: string, ...args: string[]) {
		return execFileSync("git", args, {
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
	git(base, "init", "--bare", "--template=", "-b", "main", remote);
	// Hold the first push until all three commits share a parent, then let it win.
	const run = promisify(execFile);
	const original = execFile;
	let racing = false,
		pushes = 0,
		rejected = 0;
	const ready = Promise.withResolvers<void>();
	const won = Promise.withResolvers<void>();
	const timer = setTimeout(() => {
		ready.resolve();
		won.resolve();
	}, 15000);
	t.after(() => clearTimeout(timer));
	async function gated(bin: string, args: string[], options: Parameters<typeof run>[2]) {
		if (!racing || !args.includes("push")) return run(bin, args, options);
		const n = ++pushes;
		if (n === 3) ready.resolve();
		if (n === 1) await ready.promise;
		else await won.promise;
		try {
			return await run(bin, args, options);
		} catch (error) {
			if (/non-fast-forward|fetch first/i.test(String(error))) rejected++;
			throw error;
		} finally {
			if (n === 1) won.resolve();
		}
	}
	async function load() {
		cp.execFile = Object.defineProperty(original.bind(null), promisify.custom, { value: gated });
		syncBuiltinESMExports();
		try {
			return await import("../sync.ts");
		} finally {
			cp.execFile = original;
			syncBuiltinESMExports();
		}
	}
	const { syncRepo } = await load();
	const sync = (root: string) => syncRepo(root, { testRemote: remote });
	const expected = new Map<string, Buffer>();
	function save(root: string, text: string) {
		const db = empty();
		const { items } = execute(
			db,
			{ session: "s", project: "p", worker: false },
			{ op: "save", scope: "global", text },
		);
		persist(root, empty(), db);
		const path = `events/${items[0].id}.md`;
		expected.set(path, readFileSync(join(root, path)));
	}
	save(roots[0], "shared seed");
	await sync(roots[0]);
	roots.forEach((root, i) => {
		save(root, `writer ${i}`);
	});
	racing = true;
	const results = await Promise.allSettled(roots.map(sync));
	assert.deepEqual(
		results.filter((r) => r.status === "rejected"),
		[],
	);
	assert.ok(rejected >= 2, `expected two stale pushes, got ${rejected}`);
	assert.ok(pushes >= 5);
	assert.equal(git(remote, "rev-list", "--count", "main"), "4");
	assert.equal(git(remote, "ls-tree", "-r", "--name-only", "main"), [...expected.keys()].sort().join("\n"));
	const tip = git(remote, "rev-parse", "main");
	await Promise.all(roots.map(sync));
	for (const root of roots) {
		assert.equal(git(root, "rev-parse", "HEAD"), tip);
		assert.equal(git(root, "rev-parse", "origin/main"), tip);
		assert.equal(git(root, "status", "--porcelain"), "");
		for (const [path, bytes] of expected) assert.deepEqual(readFileSync(join(root, path)), bytes);
	}
});
