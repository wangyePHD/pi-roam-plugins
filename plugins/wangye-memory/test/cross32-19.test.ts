import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Command } from "../types.ts";

const mocks: Record<string, string> = {
	"./local.ts": 'export function summarizeLocal(){throw Error("unexpected model call")}',
	"./semantic.ts": "export function indexChanges(){}; export function rerank(_,items){return items}",
	"./sync.ts": 'export function syncRepo(){throw Error("unexpected sync")}',
};
const hook = registerHooks({
	resolve(s, context, next) {
		if (Object.hasOwn(mocks, s))
			return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks[s])}` };
		return next(s, context);
	},
});
const { Device } = await import("../device.ts").finally(() => hook.deregister());

for (const mode of ["冷启动", "外部写入热重载", "原实例"]) {
	test(`${mode}：编辑拆分压缩组，归档和删除不复活`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "cross32-19-"));
		const open = () => new Device(home, "mock", () => true, false);
		let writer = open();
		const hot = mode === "外部写入热重载" ? open() : undefined;
		t.after(() => {
			hot?.stop();
			writer.stop();
			rmSync(home, { recursive: true, force: true });
		});
		const run = async (cmd: Command, device = writer) => {
			const result = await device.run({ session: "mock", project: null, worker: false }, cmd, () => true);
			assert.equal(result.error, undefined);
			return result.items;
		};
		const check = async (...expected: string[]) => {
			if (mode === "冷启动") {
				writer.stop();
				writer = open();
			}
			for (let i = 0; i < 2; i++) {
				const items = await run({ op: "recall" }, hot ?? writer);
				assert.deepEqual(items.map((x) => x.text).sort(), expected.sort());
				assert.ok(items.every((x) => !x.archived));
			}
		};
		const first = "本项目采用Redis";
		const second = "项目使用Redis";
		const edited = "项目使用SQLite";
		const [a] = await run({ op: "save", scope: "global", text: first });
		const [b] = await run({ op: "save", scope: "global", text: second });
		const [winner] = await run({ op: "update", id: a.id, revision: a.revision, pinned: true });
		await check(first);
		assert.equal((await run({ op: "list" })).length, 2);
		const [changed] = await run({ op: "update", id: b.id, revision: b.revision, text: edited });
		await check(first, edited);
		await run({ op: "update", id: a.id, revision: winner.revision, archived: true });
		await check(edited);
		await run({ op: "forget", id: b.id, revision: changed.revision });
		await check();
		const reader = hot ?? writer;
		assert.deepEqual(await run({ op: "search" }, reader), []);
		assert.deepEqual(
			(await run({ op: "search", archived: true }, reader)).map((x) => x.id),
			[a.id],
		);
		assert.deepEqual(
			(await run({ op: "list" }, reader)).map((x) => x.id),
			[a.id],
		);
	});
}
