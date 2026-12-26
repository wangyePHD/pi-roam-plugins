import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Command, Usage } from "../types.ts";

const zero: Usage = {
	injections: 0,
	estimated: 0,
	skipped: 0,
	batches: 0,
	prompt: 0,
	output: 0,
	failures: 0,
	queued: 0,
	merged: 0,
};
async function setup(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "cross32-5-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const blocked = t.mock.method(globalThis, "fetch", async () => {
		throw Error("network blocked");
	});
	const stub =
		"data:text/javascript," +
		encodeURIComponent(
			`export async function syncRepo(){throw Error('blocked')} export async function summarizeLocal(){return {facts:[],prompt:36,output:9}} export async function indexChanges(){} export async function rerank(){return []}`,
		);
	const hooks = registerHooks({
		resolve(s, c, next) {
			if (["./local.ts", "./sync.ts", "./semantic.ts"].includes(s)) return { shortCircuit: true, url: stub };
			return next(s, c);
		},
	});
	t.after(() => {
		hooks.deregister();
		assert.equal(blocked.mock.callCount(), 0);
	});
	const { Device } = await import("../device.ts");
	const make = () => new Device(home, "mock", () => true, false);
	let device = make();
	t.after(() => device.stop());
	const run = (cmd: Command, worker = true, session = "session-one", project: string | null = null) =>
		device.run({ session, project, worker }, cmd, () => true);
	const usage = async (session?: string, project?: string) =>
		(await run({ op: "list" }, false, session, project)).usage;
	return {
		run,
		usage,
		root: device.root,
		file: join(device.root, ".local", "usage.json"),
		restart() {
			device.stop();
			device = make();
		},
	};
}

test("畸形估算值和非 worker 请求不得修改计数", async (t) => {
	const { run, usage } = await setup(t);
	for (const estimated of [
		undefined,
		null,
		false,
		true,
		"42",
		{},
		[3],
		-1,
		0.1,
		NaN,
		Infinity,
		-Infinity,
		10001,
		Number.MAX_SAFE_INTEGER,
		1n,
	]) {
		assert.ok((await run({ op: "meter", estimated: estimated as number })).error, String(estimated));
	}
	assert.ok((await run({ op: "meter", estimated: 42 }, false)).error);
	assert.deepEqual(await usage(), zero);
});

test("并发计量按项目跨会话聚合，不污染其他项目或独立会话", async (t) => {
	const { run, usage, restart } = await setup(t);
	for (const p of ["alpha", "beta"])
		assert.equal((await run({ op: "link", text: p }, false, "a", p)).error, undefined);
	const values = [0, 10000, 1, 0, 21];
	const results = await Promise.all(
		values.map((estimated, i) => run({ op: "meter", estimated }, true, `s${i}`, "alpha")),
	);
	for (const r of results) {
		assert.equal(r.error, undefined);
		assert.equal(r.usage, undefined);
	}
	const expected = { ...zero, injections: 3, skipped: 2, estimated: 10022 };
	assert.deepEqual(await usage("a", "alpha"), expected);
	restart();
	assert.deepEqual(await usage("b", "alpha"), expected);
	assert.deepEqual(await usage("a", "beta"), zero);
	assert.deepEqual(await usage("s0"), zero);
});

test("恶意附加注入正文、伪造统计不能回显或落盘", async (t) => {
	const { run, usage, root, restart, file } = await setup(t);
	const marker = "正文泄漏探针";
	const payload = {
		op: "meter" as const,
		estimated: 101,
		text: marker,
		id: marker,
		binding: marker,
		turn: { question: marker, answer: marker },
		usage: { prompt: 999 },
		merged: 99,
	};
	const result = await run(payload);
	assert.equal(result.error, undefined);
	assert.doesNotMatch(JSON.stringify(result), new RegExp(marker));
	restart();
	assert.deepEqual(await usage(), { ...zero, injections: 1, estimated: 101 });
	assert.doesNotMatch(readFileSync(file, "utf8"), /session-one/);
	for (const entry of readdirSync(root, { recursive: true, withFileTypes: true }))
		if (entry.isFile()) assert.ok(!readFileSync(join(entry.parentPath, entry.name), "utf8").includes(marker));
});

test("损坏计数文件仅接受合法计数字段，不恢复 queued，重写清除正文", async (t) => {
	const { run, usage, file, restart } = await setup(t);
	await run({ op: "meter", estimated: 3 });
	restart();
	const key = Object.keys(JSON.parse(readFileSync(file, "utf8")))[0];
	writeFileSync(
		file,
		JSON.stringify({
			[key]: { estimated: -3, prompt: "77", output: 4.2, queued: 9, failures: 2, merged: 1e30, text: "正文探针" },
			bad: { estimated: 777 },
		}),
	);
	restart();
	assert.deepEqual(await usage(), { ...zero, failures: 2 });
	await run({ op: "meter", estimated: 0 });
	restart();
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { [key]: { ...zero, failures: 2, skipped: 1 } });
	writeFileSync(file, "{");
	restart();
	assert.deepEqual(await usage(), zero);
});

test("模拟总结计数与注入独立累加，排队量仅当前会话且不落盘", async (t) => {
	const { run, usage, restart } = await setup(t);
	const project = "mock-project";
	const call = (cmd: Command, worker = false) => run(cmd, worker, "a", project);
	await call({ op: "link", text: project });
	await call({ op: "settings", smart: true });
	await call({ op: "meter", estimated: 19 }, true);
	const add = () =>
		call(
			{
				op: "enqueue",
				binding: project,
				turn: {
					question: "项目的数据库迁移方案应该如何选择？",
					answer: "建议使用分阶段迁移方案，先验证备份再切换数据库。",
				},
			},
			true,
		);
	assert.equal((await add()).error, undefined);
	assert.equal((await usage("a", project))?.queued, 1);
	assert.equal((await usage("b", project))?.queued, 0);
	assert.equal((await call({ op: "flush" })).error, undefined);
	const expected = { ...zero, injections: 1, estimated: 19, batches: 1, prompt: 36, output: 9 };
	assert.deepEqual(await usage("a", project), expected);
	await add();
	restart();
	assert.deepEqual(await usage("a", project), expected);
});
