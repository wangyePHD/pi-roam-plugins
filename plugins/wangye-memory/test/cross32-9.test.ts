import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Command, Scope } from "../types.ts";

const stub =
	"data:text/javascript," +
	encodeURIComponent(`
export const indexChanges=async()=>{}, rerank=async(_, rows)=>rows;
export function summarizeLocal(){throw Error('unexpected model')}
export function syncRepo(){throw Error('unexpected sync')}`);
const hooks = registerHooks({
	resolve(name, context, next) {
		if (["./local.ts", "./semantic.ts", "./sync.ts"].includes(name)) return { shortCircuit: true, url: stub };
		return next(name, context);
	},
});
const { Device } = await import("../device.ts").finally(() => hooks.deregister());

function fixture(t: TestContext) {
	const home = mkdtempSync(join(tmpdir(), "cross32-9-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const device = new Device(home, "mock", () => true, false);
	t.after(() => device.stop());
	device.identify("p", "demo");
	async function run(cmd: Command, session = "s") {
		const r = await device.run({ session, project: "p", worker: false }, cmd, () => true);
		assert.equal(r.error, undefined);
		return r;
	}
	async function save(text: string, scope: Scope = "project", pinned = false) {
		const r = await run({ op: "save", scope, text, pinned });
		assert.equal(r.items.length, 1);
		return r.items[0];
	}
	return { save, run };
}
const a = "决策：本项目采用 Node 22.10.0";
const b = "决策: 当前项目使用 Node 22.10.0。";

test("同义决策仅在各自层级压缩，会话切换不复用其他会话的结果", async (t) => {
	const { save, run } = fixture(t);
	const ids = [];
	for (const scope of ["global", "project", "session"] as const) {
		ids.push((await save(a, scope, true)).id);
		await save(b, scope);
	}
	const recall = await run({ op: "recall" });
	assert.deepEqual(recall.items.map((i) => i.id).sort(), [...ids].sort());
	assert.equal(recall.usage?.merged, 3);
	assert.deepEqual((await run({ op: "recall" }, "other")).items.map((i) => i.id).sort(), ids.slice(0, 2).sort());
	assert.equal((await run({ op: "list" })).items.length, 6);
});

for (const [label, texts] of [
	["数字版本", [a, "决策：项目使用 Node 22.1.0", "决策：项目使用 Node 22.10.1", "决策：项目使用 Node 22.10.0-rc.1"]],
	[
		"否定",
		[
			a,
			"决策：本项目不采用 Node 22.10.0",
			"决策：本项目不再采用 Node 22.10.0",
			"决策：本项目采用 Node 22.10.0，但不用于生产",
		],
	],
] as const) {
	test(`${label}变化不能误压缩`, async (t) => {
		const { save, run } = fixture(t);
		for (const text of texts) await save(text);
		const r = await run({ op: "recall" });
		assert.deepEqual(r.items.map((i) => i.text).sort(), [...texts].sort());
		assert.equal(r.usage?.merged, 0);
	});
}

test("旧置顶胜过新同义项；取消置顶后按更新时间选择，归档后恢复另一项", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1700000000000 });
	const { save, run } = fixture(t);
	const old = await save(a, "project", true);
	t.mock.timers.tick(1000);
	const newer = await save(b);
	const winner = async () => (await run({ op: "recall" })).items.map((i) => i.id);
	assert.deepEqual(await winner(), [old.id]);
	assert.deepEqual(await winner(), [old.id]);
	assert.equal((await run({ op: "list" })).usage?.merged, 1);
	t.mock.timers.tick(1000);
	const updated = await run({ op: "update", id: old.id, revision: old.revision, pinned: false });
	assert.deepEqual(await winner(), [old.id]);
	await run({ op: "update", id: old.id, revision: updated.items[0].revision, archived: true });
	assert.deepEqual(await winner(), [newer.id]);
});
