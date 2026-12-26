import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, type TestContext, test } from "node:test";
import type { Command, Turn } from "../types.ts";

const stub =
	"data:text/javascript," +
	encodeURIComponent(
		`export const calls=[]; export async function summarizeLocal(turns){calls.push(structuredClone(turns));return {facts:[],prompt:10,output:2}} export function syncRepo(){throw Error('unexpected sync')} export function indexChanges(){} export function rerank(){throw Error('unexpected rerank')}`,
	);
const hooks = registerHooks({
	resolve(specifier, ctx, next) {
		if (["./local.ts", "./sync.ts", "./semantic.ts"].includes(specifier)) return { shortCircuit: true, url: stub };
		return next(specifier, ctx);
	},
});
after(() => hooks.deregister());
const { Device } = await import("../device.ts");
const { calls }: { calls: Turn[][] } = await import(stub);
const binding = "shared-project";
const turn = (tag: string) => ({ question: `${tag}模块采用什么缓存策略`, answer: `${tag}模块已采用分层缓存策略` });
async function setup(t: TestContext) {
	calls.length = 0;
	const home = mkdtempSync(join(tmpdir(), "cross32-4-"));
	const device = new Device(home, "mock", () => true, false);
	t.after(() => {
		device.stop();
		rmSync(home, { recursive: true, force: true });
	});
	const run = (project: string, session: string, cmd: Command, worker = false) =>
		device.run({ project, session, worker }, cmd, () => true);
	const smart = (p: string, value: boolean) => run(p, p, { op: "settings", smart: value });
	for (const p of ["alpha", "beta"])
		assert.equal((await run(p, p, { op: "link", text: binding })).sync?.project, binding);
	assert.equal((await smart("alpha", true)).sync?.smart, true);
	const enqueue = (p: string, s: string, tag: string) => run(p, s, { op: "enqueue", turn: turn(tag), binding }, true);
	const add = async (p: string, s: string, tag: string) => assert.equal((await enqueue(p, s, tag)).error, undefined);
	const flush = (p: string, s: string) => run(p, s, { op: "flush" });
	return { run, smart, enqueue, add, flush };
}

test("同标识不继承智能权限，拒绝未授权入队与刷新", async (t) => {
	const { enqueue, add, flush, run } = await setup(t);
	await add("alpha", "a", "甲");
	assert.ok((await enqueue("beta", "b", "乙")).error);
	assert.ok((await flush("beta", "b")).error);
	assert.ok((await run("alpha", "a", { op: "flush" }, true)).error);
	assert.deepEqual(calls, []);
	assert.equal((await flush("alpha", "a")).usage?.batches, 1);
	assert.deepEqual(calls, [[turn("甲")]]);
});

test("交错入队、重复并发刷新：每会话独立合批和去重", async (t) => {
	const { add, flush, run } = await setup(t);
	await add("alpha", "a", "甲");
	await add("alpha", "b", "乙");
	await add("alpha", "a", "共用");
	await add("alpha", "b", "共用");
	const results = await Promise.all([flush("alpha", "b"), flush("alpha", "b")]);
	for (const r of results) assert.equal(r.usage?.queued, 0);
	assert.deepEqual(calls, [[turn("乙"), turn("共用")]]);
	assert.equal((await run("alpha", "a", { op: "settings" })).usage?.queued, 2);
	await flush("alpha", "a");
	assert.deepEqual(calls, [
		[turn("乙"), turn("共用")],
		[turn("甲"), turn("共用")],
	]);
});

test("同标识撤权只取消本项目，混合刷新不串批", async (t) => {
	const { add, flush, smart } = await setup(t);
	await smart("beta", true);
	await add("alpha", "a", "甲");
	await add("beta", "b", "乙");
	await add("alpha", "c", "丙");
	await smart("alpha", false);
	await smart("alpha", true);
	await Promise.all([flush("alpha", "a"), flush("beta", "b"), flush("alpha", "c")]);
	assert.deepEqual(calls, [[turn("乙")]]);
});

test("会话迁移至同标识项目后，刷新不能触发旧项目原文总结", async (t) => {
	const { add, flush, smart } = await setup(t);
	await smart("beta", true);
	await add("alpha", "moving", "甲");
	await flush("beta", "moving");
	assert.deepEqual(calls, []);
	await add("beta", "moving", "乙");
	await flush("beta", "moving");
	assert.deepEqual(calls, [[turn("乙")]]);
});
