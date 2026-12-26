import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BatchQueue } from "../queue.ts";

const turn = (n: number) => ({ question: `模块${n}的迁移进展如何`, answer: "服务迁移已经完成" });

test("饱和时保留先到的25轮，排空后被拒轮次可以重投", async (t) => {
	const gate = Promise.withResolvers<void>();
	const seen: string[] = [];
	const q = new BatchQueue(async (_, __, turns) => {
		seen.push(...turns.map((x) => x.question));
		await gate.promise;
	});
	t.after(() => q.stop());
	for (let i = 0; i < 40; i++) q.add("s", "p", turn(i));
	const waits = Array.from({ length: 10 }, () => q.flush("s"));
	assert.equal(q.size("s"), 25);
	gate.resolve();
	await Promise.all(waits);
	assert.equal(q.size("s"), 0);
	q.add("s", "p", turn(25));
	await q.flush("s");
	assert.deepEqual(
		seen,
		Array.from({ length: 26 }, (_, i) => turn(i).question),
	);
});

test("64个忙会话不被挤出，取消腾位，空闲条目可被替换", async (t) => {
	const seen: string[] = [];
	const q = new BatchQueue(async (s) => {
		seen.push(s);
	});
	t.after(() => q.stop());
	for (let i = 0; i < 65; i++) q.add(String(i), "p", turn(i));
	assert.equal(q.size("64"), 0);
	for (let i = 0; i < 64; i++) assert.equal(q.size(String(i)), 1);
	q.cancel("0");
	q.add("64", "p", turn(64));
	await q.flush("64");
	q.add("65", "p", turn(65));
	await q.flush("65");
	await q.flush("0");
	assert.deepEqual(seen, ["64", "65"]);
});

test("取消后同会话同绑定重建，旧回调迟到不影响新批次", async (t) => {
	const gate = Promise.withResolvers<void>();
	const signals: AbortSignal[] = [];
	const q = new BatchQueue(async (_, __, ___, signal) => {
		signals.push(signal);
		await gate.promise;
	});
	t.after(() => q.stop());
	q.add("s", "p", turn(1));
	const first = q.flush("s");
	q.add("s", "p", turn(2));
	const queued = q.flush("s");
	const again = q.flush("s");
	q.cancel("s");
	await Promise.all([queued, again]);
	assert.ok(signals[0]?.aborted);
	q.add("s", "p", turn(1));
	const fresh = q.flush("s");
	assert.equal(q.size("s"), 1);
	gate.resolve();
	await Promise.all([first, fresh]);
	assert.equal(q.size("s"), 0);
	assert.deepEqual(
		signals.map((s) => s.aborted),
		[true, false],
	);
});

test("Device 同会话并发 flush 遇 stop：中止在途、清除待处理、忽略迟到摘要", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "cross32-16-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const stub =
		"data:text/javascript," +
		encodeURIComponent(`export const started=Promise.withResolvers(), gate=Promise.withResolvers(), calls=[];
 export async function summarizeLocal(turns,signal){calls.push(turns);started.resolve(signal);await gate.promise;return {facts:['进展：服务迁移已经完成'],prompt:10,output:5}}
 export async function syncRepo(){} export async function indexChanges(){} export async function rerank(){return []}`);
	const hook = registerHooks({
		resolve(s, c, next) {
			return ["./local.ts", "./sync.ts", "./semantic.ts"].includes(s)
				? { url: stub, shortCircuit: true }
				: next(s, c);
		},
	});
	t.after(() => hook.deregister());
	const { Device } = await import("../device.ts");
	const { started, gate, calls } = await import(stub);
	const device = new Device(home, "mock", () => true, false);
	t.after(() => device.stop());
	const owner = { session: "s", project: "p", worker: false };
	const ok = () => true;
	device.identify("p", "sample");
	const settings = await device.run(owner, { op: "settings", smart: true }, ok);
	assert.ok(settings.sync?.smart);
	const add = async (n: number) =>
		assert.equal(
			(
				await device.run(
					{ ...owner, worker: true },
					{ op: "enqueue", binding: settings.sync?.project, turn: turn(n) },
					ok,
				)
			).error,
			undefined,
		);
	const flush = () => device.run(owner, { op: "flush" }, ok);
	await add(1);
	const first = flush();
	const signal = await started.promise;
	await add(2);
	const waits = [flush(), flush(), flush()];
	await add(3);
	device.stop();
	assert.ok(signal.aborted);
	gate.resolve();
	await Promise.all([first, ...waits]);
	assert.equal(calls.length, 1);
	assert.ok((await flush()).error);
	const reopened = new Device(home, "mock", () => true, false);
	t.after(() => reopened.stop());
	const result = await reopened.run(owner, { op: "list" }, ok);
	assert.deepEqual(result.items, []);
	assert.equal(result.usage?.queued, 0);
	assert.equal(result.usage?.batches, 0);
});
