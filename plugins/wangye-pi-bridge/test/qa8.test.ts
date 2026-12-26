import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { cloneProject } from "../workspace.ts";

async function setup(t: TestContext) {
	const tmp = await mkdtemp("/tmp/qa8-");
	t.after(() => rm(tmp, { recursive: true, force: true }));
	const source = join(tmp, "repo");
	const work = join(tmp, "repo-copy");
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("/usr/bin/git", ["-c", "user.name=QA", "-c", "user.email=qa@example.invalid", ...args], {
			cwd,
			encoding: "utf8",
			env: {
				HOME: tmp,
				PATH: "/usr/bin:/bin",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_ALLOW_PROTOCOL: "file",
				GIT_TERMINAL_PROMPT: "0",
			},
		}).trim();
	const commit = (cwd: string) => {
		git(cwd, "add", "-A");
		git(cwd, "commit", "-qm", "snapshot");
		return git(cwd, "rev-parse", "HEAD");
	};
	await mkdir(join(source, "dir"), { recursive: true });
	git(source, "init", "-q", "--template=", "-b", "trunk");
	await writeFile(join(source, "dir/file"), "base");
	commit(source);
	await symlink("dir/file", join(source, "alias"));
	const head = commit(source);
	return { tmp, source, work, git, commit, head };
}

// Include Git internals: even a temporary object hardlink can alter source ctime.
async function snapshot(root: string) {
	return Promise.all(
		(await readdir(root, { recursive: true })).sort().map(async (name) => {
			const path = join(root, name);
			const info = await lstat(path, { bigint: true });
			return [
				name,
				info.ino,
				info.mode,
				info.nlink,
				info.ctimeNs,
				info.isFile() ? await readFile(path) : info.isSymbolicLink() ? await readlink(path) : null,
			];
		}),
	);
}

test("qa8: parallel copies have private history, index and working files", async (t) => {
	const { tmp, source, work, git, commit, head } = await setup(t);
	git(source, "checkout", "-q", "--detach", head);
	await writeFile(join(source, "local-only"), "private");
	const before = await snapshot(source);
	const second = join(tmp, "second");
	assert.deepEqual(await Promise.all([cloneProject(source, work), cloneProject(source, second)]), [head, head]);
	for (const copy of [work, second]) {
		assert.equal((await lstat(copy)).mode & 0o077, 0);
		assert.equal(git(copy, "rev-list", "--count", "HEAD"), "2");
		await assert.rejects(lstat(join(copy, "local-only")), { code: "ENOENT" });
	}
	await writeFile(join(work, "alias"), "experiment");
	assert.notEqual(commit(work), head);
	assert.equal(await readFile(join(second, "alias"), "utf8"), "base");
	assert.equal(git(second, "rev-parse", "HEAD"), head);
	assert.deepEqual(await snapshot(source), before);
});

test("qa8: competing for one destination never removes the winning copy", async (t) => {
	const { source, work, git, head } = await setup(t);
	const before = await snapshot(source);
	const results = await Promise.allSettled(Array.from({ length: 4 }, () => cloneProject(source, work)));
	assert.deepEqual(
		results.filter((r) => r.status === "fulfilled").map((r) => r.value),
		[head],
	);
	for (const r of results) if (r.status === "rejected") assert.equal(r.reason.code, "EEXIST");
	assert.equal(git(work, "rev-parse", "HEAD"), head);
	assert.equal(await readFile(join(work, "alias"), "utf8"), "base");
	assert.deepEqual(await snapshot(source), before);
});

test("qa8: destination aliases into source and symlinked Git metadata are unsafe", async (t) => {
	const { source, tmp, work } = await setup(t);
	const before = await snapshot(source);
	const alias = join(tmp, "alias");
	await symlink(join(source, "dir"), alias);
	await assert.rejects(cloneProject(source, join(alias, "copy")), /outside/);
	await assert.rejects(cloneProject(source, alias), { code: "EEXIST" });
	assert.equal(await readlink(alias), join(source, "dir"));
	const fake = join(tmp, "fake");
	await mkdir(fake);
	await symlink(join(source, ".git"), join(fake, ".git"));
	await assert.rejects(cloneProject(fake, work), /root/);
	await assert.rejects(lstat(work), { code: "ENOENT" });
	assert.deepEqual(await snapshot(source), before);
});

test("qa8: reject indirect traversal and metadata links before checkout", async (t) => {
	const { source, work, commit } = await setup(t);
	await symlink("..", join(source, "dir/up"));
	const link = join(source, "bad\nlink");
	for (const target of ["dir/up/../outside", "./.GiT/config"]) {
		await symlink(target, link);
		commit(source);
		const before = await snapshot(source);
		await assert.rejects(cloneProject(source, work), /symlink/);
		await assert.rejects(lstat(work), { code: "ENOENT" });
		assert.deepEqual(await snapshot(source), before);
		await rm(link);
	}
});

test("qa8: skip-worktree edits and staged deletions restored only on disk fail closed", async (t) => {
	const { source, work, git } = await setup(t);
	const file = join(source, "dir/file");
	git(source, "update-index", "--skip-worktree", "dir/file");
	await writeFile(file, "edit");
	const rejectDirty = async () => {
		const before = await snapshot(source);
		await assert.rejects(cloneProject(source, work), /tracked/);
		await assert.rejects(lstat(work), { code: "ENOENT" });
		assert.deepEqual(await snapshot(source), before);
	};
	await rejectDirty();
	git(source, "update-index", "--no-skip-worktree", "dir/file");
	await writeFile(file, "base");
	git(source, "rm", "--cached", "dir/file");
	await rejectDirty();
});
