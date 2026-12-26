import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ThingsList, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { projectSlug } from "../project.ts";

function slug(folder: string, machine = "local", from: string | null = null) {
	const row = { kind: SessionDefaultsKind.name, thing: "defaults", fixed: true, from };
	const page = () => ({ items: [{ location: { kind: "folder", location: { folder, machine } } }] });
	const ctx = {
		get(kind: unknown) {
			if (kind === OneThing) return { thing: { value: "local" } };
			if (kind === ThingsList) return { list: { watch: () => ({ value: { rows: [row] }, stop: () => {} }) } };
			return { defaults: { ofSessionDefaults: { page } } };
		},
	};
	return projectSlug(ctx as unknown as Parameters<typeof projectSlug>[0], "project" as WorkspaceId);
}

test("project fixed folder, only local Git roots and canonical GitHub origins", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "project-slug-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const git = (...args: string[]) =>
		execFileSync("/usr/bin/git", args, {
			cwd: dir,
			env: { PATH: "/usr/bin:/bin", HOME: dir, GIT_CONFIG_NOSYSTEM: "1" },
		});
	git("init", "-q");
	const set = (url: string) => git("config", "remote.origin.url", url);
	set("https://github.com/Example/Hello.World.git");
	const expected = await slug(dir);
	assert.ok(expected && /^[a-z0-9-]{3,64}$/.test(expected));
	for (const url of ["git@github.com:example/hello.world", "ssh://git@github.com/example/hello.world.git"]) {
		set(url);
		assert.equal(await slug(dir), expected);
	}
	assert.equal(await slug(dir, "other"), null);
	assert.equal(await slug(dir, "local", "parent"), null);
	const sub = join(dir, "sub");
	await mkdir(sub);
	assert.equal(await slug(sub), null);
	await symlink(join(dir, ".git"), join(sub, ".git"));
	assert.equal(await slug(sub), null);
	for (const url of [
		"https://github.com.bad/a/b",
		"https://token@github.com/a/b",
		"https://github.com/a/b?x",
		"git@github.com:a/b/c",
		"http://github.com/a/b",
		"ssh://evil@github.com/a/b",
	]) {
		set(url);
		assert.equal(await slug(dir), null);
	}
	set("https://github.com/a/b");
	git("config", "--add", "remote.origin.url", "https://github.com/a/c");
	assert.equal(await slug(dir), null);
});
