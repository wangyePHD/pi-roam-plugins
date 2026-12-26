import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Command } from "../types.ts";

test("100 项目轮询：压缩、注入与计量隔离", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "cross32-7-"));
	const stubs = new Map([
		["./local.ts", 'export function summarizeLocal(){throw Error("unexpected model")}'],
		["./sync.ts", 'export function syncRepo(){throw Error("unexpected sync")}'],
		[
			"./semantic.ts",
			`import {rank} from '${new URL("../rank.ts", import.meta.url).href}'; export function indexChanges(){} export function rerank(_,items,q){return rank(items,q)}`,
		],
	]);
	const hooks = registerHooks({
		resolve(s, c, next) {
			const code = stubs.get(s);
			return code ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(code)}` } : next(s, c);
		},
	});
	t.after(() => {
		hooks.deregister();
		rmSync(home, { recursive: true, force: true });
	});
	const { Device } = await import("../device.ts");
	const device = new Device(home, "mock", () => true, false);
	try {
		const projects = Array.from({ length: 100 }, (_, i) => `fixture-${i}`);
		async function run(project: string, cmd: Command) {
			const r = await device.run(
				{ project, session: `session-${project}`, worker: cmd.op === "recall" || cmd.op === "meter" },
				cmd,
				() => true,
			);
			assert.equal(r.error, undefined);
			return r;
		}
		for (const project of projects) {
			device.identify(project, project);
			for (const prefix of ["本项目采用 ", "当前项目使用 ", "项目使用"])
				await run(project, { op: "save", scope: "project", text: `决策：${prefix}Redis 7 ${project}` });
			await run(project, { op: "save", scope: "project", text: `约定：字体选择宋体 ${project}` });
		}
		await t.test("300 条近重复压至 100 命中，原始记录不变", async () => {
			for (const p of projects) {
				const { items } = await run(p, { op: "recall", text: "Redis 缓存策略是什么？" });
				assert.equal(items.length, 1);
				assert.ok(items[0].text.includes("Redis") && items[0].text.endsWith(` ${p}`));
				await run(p, { op: "meter", estimated: 17 });
				const list = await run(p, { op: "list" });
				assert.equal(list.items.length, 4);
				assert.equal(list.usage?.merged, 2);
			}
		});
		await t.test("300 次无关查询误注入率为零", async () => {
			let hits = 0;
			for (const text of ["怎样烘焙咖啡豆？", "Explain the lunar eclipse", "请推荐秋季旅行路线"])
				for (const p of projects) {
					const { items } = await run(p, { op: "recall", text });
					if (items.length) hits++;
					await run(p, { op: "meter", estimated: items.length ? 17 : 0 });
				}
			assert.equal(hits, 0);
		});
		await t.test("各项目注入、跳过、估算只计一次实际事件", async () => {
			for (const p of projects) {
				const u = (await run(p, { op: "list" })).usage;
				assert.deepEqual([u?.injections, u?.skipped, u?.estimated], [1, 3, 17]);
			}
		});
		await t.test("缓存淘汰不重复累计相同压缩结果", async () => {
			let merged = 0;
			for (const p of projects) merged += (await run(p, { op: "list" })).usage?.merged ?? 0;
			assert.equal(merged, 200);
		});
	} finally {
		device.stop();
	}
});
