import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Device } from "../device.ts";
import { syncRepo } from "../sync.ts";
import type { Command } from "../types.ts";

function home(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "v3qa5-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}
const open = (dir: string) => new Device(dir, "mock-owner", () => true, false);
const run = (d: Device, c: Command = { op: "settings" }, worker = false) =>
	d.run({ project: "local-id", session: "mock-session", worker }, c, () => true);
const insight: Command = { op: "insight", text: "已修复登录接口超时" };
test("重启保留关联、智能开关与进展，重新关联撤销授权", async (t) => {
	const dir = home(t);
	let d = open(dir);
	d.identify("local-id", "alpha");
	assert.ok((await run(d, insight, true)).error);
	assert.equal((await run(d, { op: "settings", smart: true })).sync?.smart, true);
	d.stop();
	d = open(dir);
	d.identify("local-id", "ignored");
	assert.equal((await run(d)).sync?.project, "alpha");
	assert.equal((await run(d, insight, true)).items.length, 1);
	await run(d, { op: "settings", smart: false });
	d.stop();
	d = open(dir);
	assert.equal((await run(d)).sync?.smart, false);
	assert.ok((await run(d, insight, true)).error);
	assert.match((await run(d, { op: "list", scope: "project" })).items[0].text, /登录接口/);
	await run(d, { op: "settings", smart: true });
	await run(d, { op: "link", text: "beta" });
	d.stop();
	d = open(dir);
	const state = await run(d);
	assert.equal(state.sync?.project, "beta");
	assert.equal(state.sync?.smart, false);
	assert.deepEqual((await run(d, { op: "list", scope: "project" })).items, []);
	assert.ok((await run(d, insight, true)).error);
});
test("本地 bare 仅共享记忆，不传播关联、停用和智能授权", async (t) => {
	const a = home(t),
		b = home(t),
		testRemote = join(home(t), "remote.git");
	execFileSync("git", ["init", "--bare", "-b", "main", testRemote], {
		env: {
			PATH: process.env.PATH,
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
			GIT_ALLOW_PROTOCOL: "file",
		},
	});
	const x = open(a),
		y = open(b);
	x.identify("local-id", "alpha");
	const saved = await run(x, { op: "save", scope: "project", text: "集成测试使用模拟时钟" });
	await run(x, { op: "settings", smart: true });
	await run(x, { op: "settings", enabled: false });
	x.stop();
	y.stop();
	for (const root of [x.root, y.root]) await syncRepo(root, { testRemote });
	const first = open(a),
		second = open(b);
	assert.equal((await run(first)).enabled, false);
	assert.equal(second.known("local-id"), false);
	second.identify("local-id", "alpha");
	const state = await run(second);
	assert.equal(state.enabled, true);
	assert.equal(state.sync?.smart, false);
	assert.equal((await run(second, { op: "list", scope: "project" })).items[0].id, saved.items[0].id);
	assert.equal((await run(first, { op: "settings", enabled: true })).sync?.smart, true);
});
