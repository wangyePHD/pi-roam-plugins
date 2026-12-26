import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Worker } from "node:worker_threads";
import { ResearchStore } from "../store.ts";
import type { Cmd, Note, Snapshot } from "../types.ts";

const note = (text: string): Note => ({ kind: "text", title: "记录", text });
const put = (text: string): Cmd => ({ op: "put", id: "same", title: "样本", blocks: [note(text)] });
const append = (text: string, revision = 1): Cmd => ({ op: "append", id: "same", revision, blocks: [note(text)] });
const read: Cmd = { op: "read", id: "same" };
function setup(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "rqa2-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	return home;
}
// Each isolate loads its own store before the parent releases all contenders.
const code = `import {parentPort,workerData} from 'node:worker_threads';
const {home,session,cmd,moduleURL}=workerData;
const {ResearchStore}=await import(moduleURL);
const store=new ResearchStore(home);
parentPort.once('message',()=>{
let result;
try { result=store.run(session,cmd); }catch(e){ result=e.message; }
parentPort.postMessage(result);
});
parentPort.postMessage('ready');`;
async function race(home: string, jobs: [string, Cmd][]) {
	const workers = jobs.map(
		([session, cmd]) =>
			new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), {
				workerData: { home, session, cmd, moduleURL: new URL("../store.ts", import.meta.url).href },
			}),
	);
	let ready = 0;
	try {
		return await Promise.all(
			workers.map(
				(w) =>
					new Promise<Snapshot | string>((resolve, reject) => {
						w.on("error", reject);
						w.on("exit", () => reject(new Error("线程未返回结果")));
						w.on("message", (msg) => {
							if (msg !== "ready") return resolve(msg);
							if (++ready === workers.length) for (const worker of workers) worker.postMessage("run");
						});
					}),
			),
		);
	} finally {
		await Promise.all(workers.map((w) => w.terminate()));
	}
}
test("独立线程争同一 revision，仅成功一次，重启后匹配胜者", async (t) => {
	const home = setup(t);
	const before = new ResearchStore(home).run("A", put("原"));
	const results = await race(
		home,
		["甲", "乙", "丙", "丁"].map((x) => ["A", append(x)]),
	);
	const winners = results.filter((r) => typeof r !== "string");
	assert.equal(winners.length, 1);
	for (const r of results) if (typeof r === "string") assert.match(r, /版本冲突|文件锁/);
	const [after] = await race(home, [["A", read]]);
	assert.deepEqual(after, winners[0]);
	assert.equal(winners[0].version, 2);
	assert.deepEqual(winners[0].boards[0].blocks, [
		...before.boards[0].blocks,
		note("甲乙丙丁"[results.indexOf(winners[0])]),
	]);
});
test("相同 ID 与版本的不同会话并行更新和读取，不串数据", async (t) => {
	const home = setup(t);
	const sessions = ["A", "a", "../A", "会话"];
	const store = new ResearchStore(home);
	for (const s of sessions) store.run(s, put(s));
	const results = await race(
		home,
		sessions.flatMap((s, i): [string, Cmd][] => [
			[s, append(`${s}!`)],
			[sessions[(i + 1) % sessions.length], read],
		]),
	);
	for (const [i, s] of sessions.entries()) {
		const final = new ResearchStore(home).run(s, read);
		assert.deepEqual(results[i * 2], final);
		assert.deepEqual(final.boards[0].blocks, [note(s), note(`${s}!`)]);
		const during = results[((i + sessions.length - 1) % sessions.length) * 2 + 1];
		if (typeof during === "string") assert.match(during, /读取时发生变化|链接/);
		else {
			assert.ok([1, 2].includes(during.version));
			assert.deepEqual(during.boards[0].blocks, final.boards[0].blocks.slice(0, during.version));
		}
	}
});
test("重启后删除重建不复用旧 revision，旧实例不可覆盖", (t) => {
	const home = setup(t);
	const old = new ResearchStore(home);
	old.run("A", put("旧"));
	const next = new ResearchStore(home);
	next.run("A", { op: "remove", id: "same", revision: 1 });
	const fresh = next.run("A", put("新"));
	assert.throws(() => old.run("A", append("过期")), /版本冲突/);
	assert.deepEqual(old.run("A", read), fresh);
});
test("模拟异常退出遗留锁：重启后仍拒写，读取及其他会话不受影响", (t) => {
	const home = setup(t);
	const original = new ResearchStore(home).run("A", put("甲"));
	const dir = join(home, ".wangye-research");
	mkdirSync(join(dir, `${readdirSync(dir)[0]}.lock`), { mode: 0o700 });
	const restarted = new ResearchStore(home);
	assert.throws(() => restarted.run("A", append("乙")), /文件锁/);
	assert.deepEqual(restarted.run("A", read), original);
	assert.equal(restarted.run("B", put("丙")).version, 1);
});
