import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "v3qa9-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const d = new Device(home, "owner", () => true, false);
	d.identify("a", "alpha");
	const run = (project: string | null, cmd: Command) =>
		d.run({ session: `session-${project}`, project, worker: false }, cmd, () => true);
	const link = (id: string | null, text: string) => run(id, { op: "link", text });
	return { d, run, link };
}
test("更换标识关闭智能采集，不迁移旧项目记忆，切回可见", async (t) => {
	const { run, link } = fixture(t);
	assert.equal((await run("a", { op: "settings", smart: true })).sync?.smart, true);
	assert.ok(!(await run("a", { op: "save", scope: "project", text: "测试用蓝杉项目" })).error);
	const next = await link("a", "beta");
	assert.equal(next.sync?.project, "beta");
	assert.equal(next.sync?.smart, false);
	assert.deepEqual((await run("a", { op: "list" })).items, []);
	await link("a", "alpha");
	assert.equal((await run("a", { op: "list" })).items[0]?.text, "测试用蓝杉项目");
});
test("自动冲突回退，显式关联同标识可读共享项目记忆", async (t) => {
	const { d, run, link } = fixture(t);
	d.identify("b", "alpha");
	assert.match((await run("b", { op: "settings" })).sync?.project ?? "", /^pi-/);
	await run("a", { op: "save", scope: "project", text: "模拟项目资料" });
	assert.deepEqual((await run("b", { op: "list" })).items, []);
	assert.equal((await link("b", "alpha")).sync?.project, "alpha");
	assert.equal((await run("b", { op: "list" })).items[0]?.text, "模拟项目资料");
});
test("无项目拒绝关联", async (t) => {
	const { link } = fixture(t);
	assert.equal((await link(null, "alpha")).error, "项目标识无效");
});
test("非法标识不改变原关联和智能设置", async (t) => {
	const { run, link } = fixture(t);
	const before = await run("a", { op: "settings", smart: true });
	for (const bad of ["", "ab", "XYZ", "a_b", "../abc", " abc", "中文名", "x".repeat(65)])
		assert.equal((await link("a", bad)).error, "项目标识无效");
	assert.deepEqual((await run("a", { op: "settings" })).sync, before.sync);
});
