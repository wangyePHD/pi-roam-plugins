import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { cloneProject } from "../workspace.ts";

async function fixture(t: TestContext) {
	const tmp = await mkdtemp("/tmp/bridge-test-");
	t.after(() => rm(tmp, { recursive: true, force: true }));
	const src = join(tmp, "-src ; $(false)");
	const work = join(tmp, "out space");
	await mkdir(src);
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("/usr/bin/git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], {
			cwd,
			encoding: "utf8",
			env: { PATH: "/usr/bin:/bin", HOME: tmp, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
		}).trim();
	const commit = () => {
		git(src, "add", "-A");
		git(src, "commit", "-qm", "fixture");
		return git(src, "rev-parse", "HEAD");
	};
	git(src, "init", "--template=", "-q", "-b", "original");
	await mkdir(join(src, "nested"));
	await writeFile(join(src, "nested/file"), "hello");
	await writeFile(join(src, ".gitignore"), "ignored\n");
	const head = commit();
	return { src, work, head, commit, git };
}

test("isolated HEAD only despite environment, hooks, refs and extra files", async (t) => {
	const { src, work, git, commit } = await fixture(t);
	await symlink("../.gitignore", join(src, "nested/link"));
	const head = commit();
	git(src, "branch", "private");
	git(src, "tag", "secret");
	git(src, "remote", "add", "origin", "/no-remote");
	await mkdir(join(src, ".git/hooks"));
	await writeFile(join(src, ".git/hooks/post-checkout"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
	for (const name of ["ignored", "untracked"]) await writeFile(join(src, name), "extra");
	const old = process.env.GIT_DIR;
	try {
		process.env.GIT_DIR = "/no-such-dir";
		assert.equal(await cloneProject(src, work), head);
	} finally {
		if (old === undefined) delete process.env.GIT_DIR;
		else process.env.GIT_DIR = old;
	}
	assert.equal(git(work, "rev-parse", "HEAD"), head);
	assert.equal(git(work, "remote"), "");
	assert.equal(git(work, "for-each-ref", "--format=%(refname)"), "refs/heads/main");
	assert.equal(await readlink(join(work, "nested/link")), "../.gitignore");
	for (const path of ["ignored", "untracked", ".git/hooks/post-checkout", ".git/objects/info/alternates"])
		await assert.rejects(stat(join(work, path)), { code: "ENOENT" });
	await rm(src, { recursive: true });
	assert.equal(git(work, "show", "HEAD:nested/file"), "hello");
	assert.equal(await readFile(join(work, "nested/file"), "utf8"), "hello");
});

test("rejects staged and unstaged edits, even with assume-unchanged", async (t) => {
	const { src, work, git } = await fixture(t);
	const file = join(src, "nested/file");
	git(src, "update-index", "--assume-unchanged", "nested/file");
	await writeFile(file, "world");
	await assert.rejects(cloneProject(src, work), /tracked/);
	git(src, "update-index", "--no-assume-unchanged", "nested/file");
	git(src, "add", "nested/file");
	await writeFile(file, "hello");
	await assert.rejects(cloneProject(src, work), /tracked/);
	await assert.rejects(stat(work), { code: "ENOENT" });
});

test("rejects escaping links and gitlinks", async (t) => {
	const { src, work, git, commit, head } = await fixture(t);
	const link = join(src, "nested/link");
	for (const target of ["/etc", "../../out", "dir/../../x"]) {
		await symlink(target, link);
		commit();
		await assert.rejects(cloneProject(src, work), /symlink/);
		await rm(link);
	}
	git(src, "add", "-A");
	git(src, "update-index", "--add", "--cacheinfo", `160000,${head},sub`);
	git(src, "commit", "-qm", "sub");
	await assert.rejects(cloneProject(src, work), /Submodules/);
});

test("rejects relative paths, subdirectories, nested and existing destinations", async (t) => {
	const { src, work } = await fixture(t);
	await assert.rejects(cloneProject(".", work));
	await assert.rejects(cloneProject(src, "work"));
	await assert.rejects(cloneProject(join(src, "nested"), work), /root/);
	await assert.rejects(cloneProject(src, join(src, "out")));
	await mkdir(work);
	await assert.rejects(cloneProject(src, work), { code: "EEXIST" });
	assert.ok((await stat(work)).isDirectory());
});

test("rejects a home directory even through a symlink", async (t) => {
	const { src, work } = await fixture(t);
	const alias = `${src}-alias`;
	await symlink(src, alias);
	const old = process.env.HOME;
	try {
		process.env.HOME = src;
		await assert.rejects(cloneProject(alias, work), /home/);
	} finally {
		if (old === undefined) delete process.env.HOME;
		else process.env.HOME = old;
	}
});
