import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

const capture: Command = { op: "capture", text: "我偏好简体中文回答。" };
const queries: Command[] = [
	{ op: "search", text: "蓝色主题" },
	{ op: "recall", text: "蓝色主题" },
];
async function setup(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "v3qa13-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const auth = { allowed: true, valid: true };
	const open = () => new Device(home, "mock", () => auth.allowed, false);
	let device = open();
	device.identify("proj", "demo");
	const run = (cmd: Command, worker = true) =>
		device.run({ project: "proj", session: "session", worker }, cmd, () => auth.valid);
	const seed = await run({ op: "save", scope: "project", text: "项目使用蓝色主题" }, false);
	assert.equal(seed.items.length, 1);
	return {
		auth,
		run,
		seed,
		reopen: () => {
			device = open();
		},
	};
}
test("权限撤销阻止在途检索和后续采集", async (t) => {
	const { auth, run, seed } = await setup(t);
	for (const key of ["allowed", "valid"] as const) {
		const pending = queries.map((q) => run(q));
		auth[key] = false;
		for (const res of await Promise.all(pending))
			assert.deepEqual(res, { items: [], enabled: false, error: "权限或项目已变更" });
		for (const cmd of [...queries, capture])
			assert.deepEqual(await run(cmd), { items: [], enabled: false, error: "记忆不可用" });
		auth[key] = true;
		assert.deepEqual((await run({ op: "list" })).items, seed.items);
	}
});
test("关闭使在途查询失效，重开设备仍禁止模型读取和写入，所有者可管理", async (t) => {
	const { run, seed, reopen } = await setup(t);
	const pending = queries.map((q) => run(q));
	assert.equal((await run({ op: "settings", enabled: false, smart: true }, false)).enabled, false);
	for (const res of await Promise.all(pending)) {
		assert.equal(res.enabled, false);
		assert.deepEqual(res.items, []);
	}
	reopen();
	for (const cmd of [
		...queries,
		capture,
		{ op: "list" },
		{ op: "save", scope: "session", text: "测试临时内容" },
		{ op: "insight", text: "已完成主题设置" },
	] as Command[]) {
		const res = await run(cmd);
		assert.equal(res.enabled, false);
		assert.equal(res.sync?.smart, false);
		assert.deepEqual(res.items, []);
	}
	assert.deepEqual((await run(queries[0], false)).items, seed.items);
	for (const cmd of [queries[1], capture]) assert.deepEqual((await run(cmd, false)).items, []);
	assert.equal((await run({ op: "settings", enabled: true }, false)).enabled, true);
	assert.deepEqual((await run({ op: "list" })).items, seed.items);
	for (const cmd of queries) assert.deepEqual((await run(cmd)).items, seed.items);
	assert.equal((await run(capture)).items.length, 1);
});
