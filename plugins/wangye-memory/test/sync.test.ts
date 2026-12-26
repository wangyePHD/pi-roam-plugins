import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { empty, execute } from "../engine.ts";
import { persist } from "../journal.ts";
import { syncRepo } from "../sync.ts";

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
function save(root: string, text: string, scope: "session" | "global" = "global") {
	const db = empty();
	const { items } = execute(db, { session: "s", project: "p", worker: false }, { op: "save", scope, text });
	persist(root, empty(), db);
	return `events/${items[0].id}.md`;
}
function commit(path: string) {
	git(path, "add", "-A");
	git(path, "commit", "-qm", "test");
}

test("offline additions converge without pushing the working index or local commits", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	const first = save(a, "Alpha"),
		second = save(b, "Beta");
	save(a, "Keep private", "session");
	writeFileSync(join(a, "events", "notes.md"), "other");
	await sync(a);
	writeFileSync(join(a, "staged"), "unrelated");
	git(a, "add", "staged");
	await sync(b);
	await sync(a);
	assert.equal(git(a, "diff", "--cached", "--name-only"), "staged");
	assert.equal(git(a, "rev-parse", "HEAD"), git(b, "rev-parse", "HEAD"));
	assert.equal(git(remote, "ls-tree", "-r", "--name-only", "main"), [first, second].sort().join("\n"));
	commit(a);
	const old = git(a, "rev-parse", "HEAD");
	const third = save(a, "Gamma");
	await sync(a);
	assert.equal(git(a, "rev-parse", "HEAD"), old);
	assert.equal(git(a, "rev-parse", "origin/main"), git(remote, "rev-parse", "main"));
	assert.equal(git(remote, "ls-tree", "-r", "--name-only", "main"), [first, second, third].sort().join("\n"));
	assert.equal(git(remote, "rev-list", "--count", "main"), "3");
});

test("invalid event, symlink and conflicting identity never overwrite or push", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	const first = save(a, "One"),
		other = save(b, "Two");
	await sync(a);
	const tip = git(remote, "rev-parse", "main");
	const dest = join(b, first);
	const bytes = readFileSync(join(b, other));
	writeFileSync(dest, bytes);
	await assert.rejects(sync(b));
	assert.deepEqual(readFileSync(dest), bytes);
	writeFileSync(dest, "oops");
	await assert.rejects(sync(b));
	rmSync(dest);
	symlinkSync(join(a, first), dest);
	await assert.rejects(sync(b));
	assert.equal(git(remote, "rev-parse", "main"), tip);
});

test("existing docs survive; remote edits are rejected before import", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	git(remote, "init", "-b", "main", a);
	writeFileSync(join(a, "README.md"), "docs");
	writeFileSync(join(a, ".gitignore"), ".local/\n");
	commit(a);
	git(a, "push", "-q", remote, "main");
	const event = save(a, "One");
	await sync(a);
	await sync(b);
	assert.equal(readFileSync(join(b, "README.md"), "utf8"), "docs");
	const original = readFileSync(join(b, event), "utf8");
	writeFileSync(join(a, event), original.replace("One", "Two"));
	commit(a);
	git(a, "push", "-q", remote, "main");
	await assert.rejects(sync(b));
	assert.equal(readFileSync(join(b, event), "utf8"), original);
});

test("simultaneous pushes on independent machines retry from the new tip", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	const first = save(a, "Alpha"),
		second = save(b, "Beta");
	await Promise.all([sync(a), sync(b)]);
	assert.equal(git(remote, "ls-tree", "-r", "--name-only", "main"), [first, second].sort().join("\n"));
});

test("remote non-event additions are rejected without publishing local work", async (t) => {
	const { a, b, remote, sync } = fixture(t);
	save(a, "Alpha");
	await sync(a);
	save(b, "Beta");
	writeFileSync(join(a, "README.md"), "late non-event");
	commit(a);
	git(a, "push", "-q", remote, "main");
	const before = git(remote, "rev-parse", "main");
	await assert.rejects(sync(b));
	assert.equal(git(remote, "rev-parse", "main"), before);
});
