import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("自动同步：首写后 30 秒合批、每 5 分钟轮询、停止取消两类定时器", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "v3qa11-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	// Replace the entire transport before loading Device; no Git process or remote.
	const stub =
		"data:text/javascript," +
		encodeURIComponent(`export const calls=[]; export async function syncRepo(){calls.push(Date.now())}`);
	const hooks = registerHooks({
		resolve(specifier, context, next) {
			if (specifier === "./sync.ts") return { shortCircuit: true, url: stub };
			return next(specifier, context);
		},
	});
	t.after(() => hooks.deregister());
	const { Device } = await import("../device.ts");
	const { calls } = await import(stub);
	t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 0 });
	const device = new Device(home, "tester", () => true, false);
	const internals = device as unknown as { remote: boolean; active?: Promise<void> };
	internals.remote = true;
	const advance = async (ms: number) => {
		t.mock.timers.tick(ms);
		await internals.active;
	};
	const save = async (text: string) => {
		const r = await device.run(
			{ session: "test", project: null, worker: false },
			{ op: "save", scope: "global", text },
			() => true,
		);
		assert.equal(r.error, undefined);
	};
	device.start();
	await internals.active;
	device.start();
	assert.deepEqual(calls, [0]);
	await save("测试记录甲");
	await advance(20000);
	await save("测试记录乙");
	await advance(9999);
	assert.deepEqual(calls, [0]);
	await advance(1);
	assert.deepEqual(calls, [0, 30000]);
	await advance(269999);
	assert.deepEqual(calls, [0, 30000]);
	await advance(1);
	assert.deepEqual(calls, [0, 30000, 300000]);
	await advance(300000);
	assert.deepEqual(calls, [0, 30000, 300000, 600000]);
	await save("测试记录丙");
	const stoppedSync = t.mock.method(device as unknown as { sync(): Promise<void> }, "sync", async () => {});
	device.stop();
	await advance(30000);
	assert.equal(
		(
			await device.run(
				{ session: "test", project: null, worker: false },
				{ op: "save", scope: "global", text: "测试记录丁" },
				() => true,
			)
		).error,
		"记忆不可用",
	);
	await advance(600000);
	assert.equal(stoppedSync.mock.callCount(), 0);
	assert.deepEqual(calls, [0, 30000, 300000, 600000]);
});
