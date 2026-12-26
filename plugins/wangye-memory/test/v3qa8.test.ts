import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

const place = { session: "session-a", project: "project-a", worker: false };
const yes = () => true;
function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "v3qa8-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const auth = { owner: "alice", valid: true };
	const device = new Device(home, "alice", () => auth.owner === "alice", false);
	device.identify(place.project, "demo");
	const run = (cmd: Command, worker = false) => device.run({ ...place, worker }, cmd, () => auth.valid);
	return { home, auth, run };
}
const save: Command = { op: "save", scope: "project", text: "测试项目使用蓝色主题" };
test("denied callers cannot read, write or relink", async (t) => {
	const { auth, run } = fixture(t);
	const seed = await run(save);
	assert.equal(seed.items.length, 1);
	for (const worker of [false, true])
		for (const owner of ["bob", "alice"]) {
			auth.owner = owner;
			auth.valid = owner !== "alice";
			for (const cmd of [
				{ op: "list" },
				{ ...save, text: "拒绝写入" },
				{ op: "link", text: "other" },
			] as Command[]) {
				assert.deepEqual(await run(cmd, worker), { items: [], enabled: false, error: "记忆不可用" });
			}
		}
	auth.valid = true;
	const result = await run({ op: "list" });
	assert.equal(result.sync?.project, "demo");
	assert.deepEqual(result.items, seed.items);
});
test("worker cannot manage device or mutate persistent records", async (t) => {
	const { run } = fixture(t);
	const seed = await run(save);
	const { id, revision } = seed.items[0];
	for (const cmd of [
		{ op: "link", text: "other" },
		{ op: "settings", enabled: false, smart: true },
		{ op: "sync" },
	] as Command[])
		assert.equal((await run(cmd, true)).error, "需要所有者操作");
	for (const cmd of [
		{ ...save, text: "越权写入" },
		{ ...save, scope: "global" },
		{ op: "update", id, revision, text: "修改内容" },
		{ op: "history", id },
		{ op: "forget", id, revision },
	] as Command[])
		assert.equal((await run(cmd, true)).error, "不允许此操作");
	const result = await run({ op: "list" });
	assert.deepEqual(result.items, seed.items);
	assert.equal(result.sync?.smart, false);
	assert.equal(result.sync?.project, "demo");
	assert.equal(result.enabled, true);
	assert.equal((await run({ ...save, scope: "session" }, true)).items.length, 1);
});
test("owner change rejects reopening and in-flight search", async (t) => {
	const { home, auth, run } = fixture(t);
	assert.equal((await run(save)).items.length, 1);
	assert.throws(() => new Device(home, "bob", yes, false), /Wrong owner/);
	const search: Command = { op: "search", text: "蓝色主题" };
	assert.equal((await run(search, true)).items.length, 1);
	const pending = run(search, true);
	auth.owner = "bob";
	assert.deepEqual(await pending, { error: "权限或项目已变更", enabled: false, items: [] });
});
