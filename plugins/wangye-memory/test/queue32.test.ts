import assert from "node:assert/strict";
import { test } from "node:test";
import { BatchQueue } from "../queue.ts";

const turn = (i: number) => ({ question: `问题${i}`, answer: `回答${i}` });

test("按会话满五轮或末次有效输入后空闲 90 秒，重复不延时也不重放", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const seen: string[] = [];
	const queue = new BatchQueue(async (session, _, turns) => {
		seen.push(`${session}:${turns.length}`);
	});
	queue.add("b", "p", turn(1));
	t.mock.timers.tick(80_000);
	queue.add("b", "p", turn(2));
	for (let i = 1; i <= 5; i++) queue.add("a", "p", turn(i));
	assert.deepEqual(seen, ["a:5"]);
	await queue.flush("a");
	queue.add("a", "p", turn(1));
	assert.equal(queue.size("a"), 0);
	t.mock.timers.tick(89_999);
	queue.add("b", "p", turn(1));
	assert.equal(queue.size("b"), 2);
	assert.deepEqual(seen, ["a:5"]);
	t.mock.timers.tick(1);
	assert.deepEqual(seen, ["a:5", "b:2"]);
	await queue.flush("b");
	assert.equal(queue.size("b"), 0);
});

test("全局串行，重复 flush 等待同一批，失败不阻塞下批", async () => {
	const gate = Promise.withResolvers<void>();
	const seen: string[] = [];
	const queue = new BatchQueue(async (session) => {
		seen.push(session);
		if (session === "a") {
			await gate.promise;
			throw Error("offline");
		}
	});
	queue.add("a", "p", turn(1));
	const first = queue.flush("a");
	queue.add("b", "p", turn(1));
	const second = queue.flush("b");
	const again = queue.flush("b");
	await Promise.resolve();
	assert.deepEqual(seen, ["a"]);
	gate.resolve();
	await Promise.all([first, second, again]);
	assert.deepEqual(seen, ["a", "b"]);
	assert.equal(queue.size("a"), 0);
});

test("换绑定、取消、停止清理等待批次和定时器，中止运行中的回调", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const seen: string[] = [];
	const signals: AbortSignal[] = [];
	const queue = new BatchQueue(async (_, binding, turns, signal) => {
		seen.push(`${binding}:${turns.length}`);
		signals.push(signal);
		await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
	});
	queue.add("a", "old", turn(1));
	const first = queue.flush("a");
	queue.add("a", "old", turn(2));
	queue.add("b", "p", turn(1));
	const skipped = queue.flush("b");
	queue.cancel("b");
	queue.add("a", "new", turn(1));
	assert.ok(signals[0]?.aborted);
	const last = queue.flush("a");
	await Promise.all([first, skipped]);
	assert.equal(signals[1]?.aborted, false);
	queue.add("c", "p", turn(3));
	queue.stop();
	assert.ok(signals[1]?.aborted);
	queue.add("c", "p", turn(4));
	t.mock.timers.tick(100_000);
	await last;
	assert.equal(queue.size("c"), 0);
	assert.deepEqual(seen, ["old:1", "new:1"]);
});

test("慢回调下限制每会话积压与总会话数", async () => {
	const gate = Promise.withResolvers<void>();
	const queue = new BatchQueue(() => gate.promise);
	for (let i = 0; i < 100; i++) queue.add("a", "p", turn(i));
	assert.equal(queue.size("a"), 25);
	for (let i = 0; i < 100; i++) queue.add(String(i), "p", turn(i));
	assert.equal(queue.size("99"), 0);
	queue.stop();
	gate.resolve();
});
