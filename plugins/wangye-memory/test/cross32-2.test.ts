import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Command, Turn } from "../types.ts";

test("Device 五轮自动合批、本机统计与失败隔离", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "cross32-2-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const network = t.mock.method(globalThis, "fetch", async () => {
		throw Error("offline");
	});
	const stub = `data:text/javascript,${encodeURIComponent(`
export {brief,validSummary} from '${new URL("../distill.ts", import.meta.url)}';
export {validInsight} from '${new URL("../smart.ts", import.meta.url)}';
export const calls=[], forbidden=[];
export function distill(){forbidden.push('distill');throw Error('main model')}
export function summarize(){forbidden.push('summarize');throw Error('main model')}
export function syncRepo(){forbidden.push('sync');throw Error('offline')}
export function indexChanges(){}
export async function rerank(root,items){return items}
export async function summarizeLocal(turns){
 calls.push(structuredClone(turns));
 if(calls.length===2) throw Error('local unavailable');
 return {facts:['进展：已完成缓存回归测试'],prompt:234,output:17};
}`)}`;
	const hooks = registerHooks({
		resolve(name, ctx, next) {
			if (["./smart.ts", "./distill.ts", "./local.ts", "./semantic.ts", "./sync.ts"].includes(name))
				return { shortCircuit: true, url: stub };
			return next(name, ctx);
		},
	});
	t.after(() => hooks.deregister());
	const { Device } = await import("../device.ts");
	const { calls, forbidden } = await import(stub);
	const open = () => new Device(home, "mock", () => true, false);
	let device = open();
	t.after(() => device.stop());
	const project = "demo",
		binding = "mock-cache";
	device.identify(project, binding);
	const run = async (cmd: Command, session = "a") => {
		const result = await device.run({ project, session, worker: cmd.op === "enqueue" }, cmd, () => true);
		assert.equal(result.error, undefined);
		return result;
	};
	await run({ op: "settings", smart: true });
	const turns = Array.from({ length: 11 }, (_, i) => ({
		question: `缓存模块第${i + 1}组验证进度如何`,
		answer: "已完成缓存回归测试",
	}));
	const enqueue = (turn: Turn, session = "a") => run({ op: "enqueue", turn, binding }, session);
	await enqueue(turns[10], "b");
	for (const turn of turns.slice(0, 4)) await enqueue(turn);
	await setImmediate();
	assert.deepEqual(calls, []);
	const list = () => run({ op: "list" });
	assert.equal((await list()).usage?.queued, 4);
	await enqueue(turns[4]);
	await setImmediate();
	assert.deepEqual(calls, [turns.slice(0, 5)]);
	const first = await list();
	assert.deepEqual(
		first.items.map((i) => [i.scope, i.text]),
		[["project", "进展：已完成缓存回归测试"]],
	);
	const expected = {
		injections: 0,
		estimated: 0,
		skipped: 0,
		batches: 1,
		prompt: 234,
		output: 17,
		failures: 0,
		merged: 0,
		queued: 0,
	};
	assert.deepEqual(first.usage, expected);
	for (const turn of turns.slice(5, 10)) await enqueue(turn);
	await setImmediate();
	assert.deepEqual(calls, [turns.slice(0, 5), turns.slice(5, 10)]);
	expected.failures = 1;
	const second = await list();
	assert.deepEqual(second.usage, expected);
	assert.deepEqual(second.items, first.items);
	assert.equal((await run({ op: "list" }, "b")).usage?.queued, 1);
	device.stop();
	device = open();
	assert.deepEqual((await run({ op: "list" }, "b")).usage, expected);
	assert.deepEqual(forbidden, []);
	assert.equal(network.mock.callCount(), 0);
});
