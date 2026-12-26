import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { loadVault } from "../journal.ts";
import type { Command } from "../types.ts";

const stub =
	"data:text/javascript," +
	encodeURIComponent(`
export const model = {};
export function summarizeLocal(turns, signal) { return model.run(signal) }
export async function indexChanges() {}
export async function rerank() { throw Error('unexpected ranking') }
export async function syncRepo() { throw Error('unexpected sync') }
`);
const hooks = registerHooks({
	resolve(specifier, context, next) {
		if (["./local.ts", "./semantic.ts", "./sync.ts"].includes(specifier)) return { shortCircuit: true, url: stub };
		return next(specifier, context);
	},
});
const { Device } = await import("../device.ts");
hooks.deregister();
const { model } = await import(stub);
const binding = "mock-alpha";
const turn = { question: "项目索引迁移进度如何", answer: "项目索引迁移已完成" };
const fact = `进展：${turn.answer}`;
const enable: Command = { op: "settings", enabled: true, smart: true };
async function setup(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "cross32-3-"));
	const device = new Device(home, "mock", () => true, false);
	t.after(() => {
		device.stop();
		rmSync(home, { recursive: true, force: true });
	});
	const calls: AbortSignal[] = [];
	let release = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	// Deliberately ignore abort: the model may still return a usable result.
	model.run = async (signal: AbortSignal) => {
		calls.push(signal);
		await gate;
		return { facts: [fact], prompt: 20, output: 10 };
	};
	const run = async (cmd: Command) => {
		const result = await device.run(
			{ session: "mock-session", project: "mock-project", worker: cmd.op === "enqueue" },
			cmd,
			() => true,
		);
		assert.equal(result.error, undefined);
		return result;
	};
	device.identify("mock-project", binding);
	assert.equal((await run(enable)).sync?.smart, true);
	await run({ op: "enqueue", binding, turn });
	const queued = async () => (await run({ op: "list" })).usage?.queued;
	assert.equal(await queued(), 1);
	return { calls, release, run, queued, rows: () => loadVault(device.root).rows };
}

test("对照：有效批次可写入项目", async (t) => {
	const { release, run, rows } = await setup(t);
	release();
	await run({ op: "flush" });
	assert.deepEqual(
		rows().map((r) => [r.anchor, r.current.text]),
		[[binding, fact]],
	);
});
const changes: Record<string, Command> = {
	关闭自动记忆: { op: "settings", enabled: false },
	关闭智能提取: { op: "settings", smart: false },
	更换标识: { op: "link", text: "mock-beta" },
};
for (const [name, change] of Object.entries(changes)) {
	for (const running of [false, true]) {
		test(`${running ? "模型未返回" : "排队中"}${name}，恢复后旧轮次仍不可回写`, async (t) => {
			t.mock.timers.enable({ apis: ["setTimeout"] });
			const { calls, release, run, queued, rows } = await setup(t);
			const batch = running ? run({ op: "flush" }) : undefined;
			await setImmediate();
			assert.equal(calls.length, running ? 1 : 0);
			const changed = await run(change);
			if (change.op === "link") assert.equal(changed.sync?.project, change.text);
			else if (change.enabled === false) assert.equal(changed.enabled, false);
			else assert.equal(changed.sync?.smart, false);
			assert.equal(await queued(), 0);
			if (running) assert.equal(calls[0].aborted, true);
			// Restore the original binding and both switches before resolving the old call.
			if (change.op === "link") await run({ op: "link", text: binding });
			assert.equal((await run(enable)).sync?.smart, true);
			release();
			await batch;
			t.mock.timers.tick(90001);
			await setImmediate();
			assert.equal(calls.length, running ? 1 : 0);
			assert.deepEqual(rows(), []);
		});
	}
}
