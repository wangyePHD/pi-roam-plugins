import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Command } from "../types.ts";

const rankUrl = new URL("../rank.ts", import.meta.url).href;
const stubs = new Map([
	["./local.ts", 'export async function summarizeLocal(){throw Error("offline")}'],
	["./sync.ts", 'export async function syncRepo(){throw Error("offline")}'],
	[
		"./semantic.ts",
		`import {rank} from ${JSON.stringify(rankUrl)}; export async function indexChanges(){} export async function rerank(_,items,q){return rank(items,q)}`,
	],
]);
const hooks = registerHooks({
	resolve(name, ctx, next) {
		const code = stubs.get(name);
		return code ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(code)}` } : next(name, ctx);
	},
});
const { Device } = await import("../device.ts").finally(() => hooks.deregister());
function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "cross32-15-"));
	const device = new Device(home, "mock", () => true, false);
	t.after(() => {
		device.stop();
		rmSync(home, { recursive: true, force: true });
	});
	device.identify("p", "mock-project");
	const run = (cmd: Command) =>
		device.run({ session: "s", project: "p", worker: cmd.op === "recall" }, cmd, () => true);
	async function save(text: string, pinned = false) {
		const r = await run({ op: "save", scope: "project", text, pinned });
		assert.equal(r.error, undefined);
		return r.items[0];
	}
	async function recall(text: string) {
		const r = await run({ op: "recall", text });
		assert.equal(r.error, undefined);
		assert.ok(r.enabled);
		const bodies = r.items.map((i) => i.text);
		assert.ok(bodies.length <= 4);
		assert.ok(bodies.join("").length <= 800);
		return bodies;
	}
	return { run, save, recall };
}

test("四条硬上限，置顶命中不重复", async (t) => {
	const { save, recall } = fixture(t);
	const pin = await save("缓存策略优先本机", true);
	for (const s of ["容量", "淘汰", "分片", "刷新", "预热"]) await save(`缓存${s}方案`);
	const rows = await recall("缓存");
	assert.equal(rows[0], pin.text);
	assert.equal(new Set(rows).size, 4);
});

test("置顶后跳过超预算命中，短条恰好补满800", async (t) => {
	const { save, recall } = fixture(t);
	const pin = await save("甲".repeat(796), true);
	await save("数据库迁移方案");
	await save("数据库表");
	assert.deepEqual(await recall("数据库迁移方案 数据库表"), [pin.text, "数据库表"]);
});

test("单条800 UTF-16原样召回，801新增与更新均拒绝", async (t) => {
	const { run, save, recall } = fixture(t);
	const body = `缓存${"🍎".repeat(399)}`;
	const { id, revision } = await save(body);
	const text = `${body}甲`;
	assert.ok((await run({ op: "save", scope: "project", text })).error);
	assert.ok((await run({ op: "update", id, revision, text })).error);
	assert.deepEqual(await recall("缓存"), [body]);
	assert.deepEqual(
		(await run({ op: "list" })).items.map((i) => i.text),
		[body],
	);
});

test("普通无关提问不填充历史，继续上次工作有内容", async (t) => {
	const { save, recall } = fixture(t);
	const row = await save("进展：完成订单导出");
	assert.deepEqual(await recall("如何修剪玫瑰花枝"), []);
	assert.deepEqual(await recall("继续上次工作"), [row.text]);
});

test("置顶例外与相关项共存，闲聊不注入", async (t) => {
	const { save, recall } = fixture(t);
	await save("保留中文注释", true);
	await save("数据库每日备份");
	await save("海边旅行计划");
	assert.deepEqual(await recall("postgresql"), ["保留中文注释", "数据库每日备份"]);
	assert.deepEqual(await recall("如何修剪玫瑰花枝"), ["保留中文注释"]);
	assert.deepEqual(await recall("谢谢！"), []);
});

test("英文单词内部的 resume 不应触发续接", async (t) => {
	const { save, recall } = fixture(t);
	await save("订单导出完成");
	assert.deepEqual(await recall("What is presumed innocence?"), []);
});
