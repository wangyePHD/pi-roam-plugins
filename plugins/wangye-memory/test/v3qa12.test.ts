import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { isEvent } from "../journal.ts";
import { syncRepo } from "../sync.ts";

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
	}).trimEnd();
}
function setup(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "qa12-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const testRemote = join(base, "remote.git"),
		root = join(base, "root");
	git(base, "init", "--bare", "--template=", "-b", "main", testRemote);
	mkdirSync(join(root, "events"), { recursive: true });
	return { root, sync: () => syncRepo(root, { testRemote }), remote: (...args: string[]) => git(testRemote, ...args) };
}
function event(root: string, id = randomUUID()) {
	const path = `events/${id}.md`;
	const data = `# Memory v1 ${id}\n\n    ${JSON.stringify({ op: "forget", parent: randomUUID() })}\n\n\n`;
	assert.ok(isEvent(data, id));
	writeFileSync(join(root, path), data);
	return { path, data };
}
test("same id, two independently valid events: neither side overwritten", async (t) => {
	const { root, sync, remote } = setup(t);
	const id = randomUUID();
	const first = event(root, id);
	await sync();
	const tip = remote("rev-parse", "main");
	const second = event(root, id);
	assert.notEqual(first.data, second.data);
	event(root);
	await assert.rejects(sync(), /校验失败或事件冲突/);
	assert.equal(remote("rev-parse", "main"), tip);
	assert.equal(readFileSync(join(root, first.path), "utf8"), second.data);
	assert.equal(remote("show", `main:${first.path}`), first.data.trimEnd());
});
test("invalid event blocks batch; retry publishes only valid events, not index or private files", async (t) => {
	const { root, sync, remote } = setup(t);
	const first = event(root);
	await sync();
	const tip = remote("rev-parse", "main");
	const second = event(root);
	const bad = event(root);
	writeFileSync(join(root, bad.path), `${bad.data}private trailer`);
	mkdirSync(join(root, ".local"));
	const files = ["notes.md", "events/draft.md", ".env", `.local/${randomUUID()}.md`];
	for (const path of files) writeFileSync(join(root, path), "private");
	git(root, "add", "notes.md");
	await assert.rejects(sync(), /校验失败或事件冲突/);
	assert.equal(remote("rev-parse", "main"), tip);
	assert.equal(readFileSync(join(root, bad.path), "utf8"), `${bad.data}private trailer`);
	rmSync(join(root, bad.path));
	await sync();
	assert.deepEqual(
		remote("log", "--format=", "--name-only", "main").split(/\s+/).sort(),
		[first.path, second.path].sort(),
	);
	assert.equal(git(root, "diff", "--cached", "--name-only"), "notes.md");
	for (const path of files) assert.equal(readFileSync(join(root, path), "utf8"), "private");
});
