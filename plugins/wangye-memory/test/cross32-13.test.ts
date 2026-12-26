import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadVault } from "../journal.ts";
import type { Command } from "../types.ts";

const moduleURL = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const local = moduleURL(`export let summarizeLocal; export function install(fn){summarizeLocal=fn}`);
const mocks = new Map([
	["./local.ts", local],
	["./semantic.ts", moduleURL("export async function indexChanges(){}; export async function rerank(){return []}")],
	["./sync.ts", moduleURL('export async function syncRepo(){throw Error("unexpected sync")}')],
]);
const hooks = registerHooks({
	resolve(specifier, context, next) {
		const url = mocks.get(specifier);
		return url ? { shortCircuit: true, url } : next(specifier, context);
	},
});
const { Device } = await import("../device.ts");
const { install } = await import(local);
hooks.deregister();

for (const scenario of ["授权有效", "项目重绑定", "项目换绑后恢复", "账号撤权", "鉴权异常"]) {
	test(`Device 在途批次：${scenario}`, { timeout: 3000 }, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "cross32-13-"));
		const device = new Device(home, "mock", () => true, false);
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		t.after(() => {
			device.stop();
			release.resolve();
			rmSync(home, { recursive: true, force: true });
		});
		const place = { session: "session-a", project: "project-a", worker: false };
		const binding = "alpha-test";
		device.identify(place.project, binding);
		const run = async (cmd: Command) => {
			const result = await device.run({ ...place, worker: cmd.op === "enqueue" }, cmd, () => true);
			assert.equal(result.error, undefined);
		};
		let access = true;
		const checks: string[][] = [];
		device.checkSession = async (session, project) => {
			checks.push([session, project]);
			if (!access && scenario === "鉴权异常") throw Error("mock unavailable");
			return access;
		};
		const answer = "完成了分区索引迁移";
		const fact = `进展：${answer}`;
		// Deliberately return a valid response even after cancellation.
		install(async () => {
			entered.resolve();
			await release.promise;
			return { facts: [fact], prompt: 32, output: 12 };
		});
		await run({ op: "settings", smart: true });
		await run({ op: "enqueue", binding, turn: { question: "数据库迁移进展如何", answer } });
		const pending = device.run(place, { op: "flush" }, () => true);
		await entered.promise;
		assert.deepEqual(checks, [[place.session, place.project]]);
		if (scenario.startsWith("项目")) {
			await run({ op: "link", text: "beta-test" });
			if (scenario === "项目换绑后恢复") await run({ op: "link", text: binding });
			await run({ op: "settings", smart: true });
		} else if (scenario !== "授权有效") access = false;
		release.resolve();
		await pending;
		const rows = loadVault(device.root).rows;
		assert.deepEqual(
			rows.map((r) => [r.anchor, r.current.text]),
			scenario === "授权有效" ? [[binding, fact]] : [],
		);
		if (!access) assert.deepEqual(checks.at(1), [place.session, place.project]);
	});
}
