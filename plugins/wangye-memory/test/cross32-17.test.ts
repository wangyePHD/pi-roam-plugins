import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Command } from "../types.ts";

test("Device：本地模型失联只计一次失败，保留规则记忆，不写入未验证摘要", async (t) => {
	const tempHome = mkdtempSync(join(tmpdir(), "cross32-17-"));
	t.after(() => rmSync(tempHome, { recursive: true, force: true }));
	const stub =
		"data:text/javascript," +
		encodeURIComponent(`export const calls=[];
export async function summarizeLocal(turns){calls.push(turns.length);throw new Error('ECONNREFUSED')}
export function indexChanges(){} export function rerank(){return []} export function syncRepo(){throw new Error('unexpected sync')}`);
	const hooks = registerHooks({
		resolve(specifier, context, next) {
			if (["./local.ts", "./semantic.ts", "./sync.ts"].includes(specifier)) return { shortCircuit: true, url: stub };
			return next(specifier, context);
		},
	});
	t.after(() => hooks.deregister());
	const fetch = t.mock.method(globalThis, "fetch", async () => {
		throw new Error("unexpected network");
	});
	const { Device } = await import("../device.ts");
	const { loadVault } = await import("../journal.ts");
	const { calls } = await import(stub);
	const device = new Device(tempHome, "mock", () => true, false);
	try {
		const project = "mock-project",
			binding = "blue-test";
		device.identify(project, binding);
		const run = async (cmd: Command, worker = false) => {
			const r = await device.run({ session: "mock-session", project, worker }, cmd, () => true);
			assert.equal(r.error, undefined);
			return r;
		};
		await run({ op: "settings", smart: true });
		const question = "项目采用蓝杉框架。";
		const captured = await run({ op: "capture", text: question }, true);
		assert.equal(captured.items.length, 1);
		const before = loadVault(device.root);
		assert.deepEqual(
			before.rows.map((r) => r.current),
			captured.items,
		);
		for (let i = 1; i <= 5; i++)
			await run({ op: "enqueue", binding, turn: { question, answer: `进展：已完成第${i}个模块的迁移` } }, true);
		const result = await run({ op: "flush" });
		assert.deepEqual(calls, [5]);
		assert.equal(result.usage?.failures, 1);
		assert.equal(result.usage?.queued, 0);
		assert.equal(result.usage?.output, 0);
		assert.equal((await run({ op: "flush" })).usage?.failures, 1);
		assert.deepEqual(calls, [5]);
		assert.equal(fetch.mock.callCount(), 0);
		assert.deepEqual((await run({ op: "list" })).items, captured.items);
		assert.deepEqual(loadVault(device.root), before);
	} finally {
		device.stop();
	}
});
