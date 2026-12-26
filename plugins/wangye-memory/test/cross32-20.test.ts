import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { registerHooks } from "node:module";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { loadVault } from "../journal.ts";
import type { Command } from "../types.ts";

const turns = ["索引迁移", "缓存改造", "报表导出", "日志归档", "接口迁移"].map((name) => ({
	question: `${name}进度如何`,
	answer: `${name}已经完成`,
}));
const fact = { turn: 1, kind: "进展", text: turns[0].answer, evidence: turns[0].answer };
for (const statusCode of [200, 307])
	test(`本机五轮合批 HTTP ${statusCode}：项目事件重建与禁止外发`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "cross32-20-"));
		const root = join(home, ".pi-memory");
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const denied = () => {
			throw Error("network disabled");
		};
		const blocked = [
			t.mock.method(globalThis, "fetch", denied),
			t.mock.method(https, "request", denied),
			t.mock.method(Socket.prototype, "connect", denied),
		];
		const hooks = registerHooks({
			resolve(spec, ctx, next) {
				if (spec === "./semantic.ts")
					return {
						shortCircuit: true,
						url: "data:text/javascript,export async function indexChanges(){} export async function rerank(){}",
					};
				return next(spec, ctx);
			},
		});
		t.after(() => hooks.deregister());
		const calls: { opts: http.RequestOptions; body: string }[] = [];
		t.mock.method(http, "request", (opts: http.RequestOptions) => {
			const req = new EventEmitter();
			return Object.assign(req, {
				end(body: string) {
					calls.push({ opts, body });
					const raw = JSON.stringify({
						model: "qwen3:1.7b",
						done: true,
						prompt_eval_count: 81,
						eval_count: 27,
						message: {
							content: JSON.stringify({
								facts: [fact, fact, { ...fact, turn: 2, text: "索引迁移已经完成并上线" }],
							}),
						},
					});
					req.emit(
						"response",
						Object.assign(Readable.from([Buffer.from(raw)]), {
							statusCode,
							headers: { location: "https://example.invalid/" },
						}),
					);
				},
			});
		});
		const { Device } = await import("../device.ts");
		const create = () => {
			const d = new Device(home, "mock", () => true, false);
			t.after(() => d.stop());
			return d;
		};
		const device = create();
		const place = { session: "session-alpha", project: "device-alpha", worker: false };
		const binding = "shared-alpha";
		const run = async (cmd: Command) => {
			const result = await device.run({ ...place, worker: cmd.op === "enqueue" }, cmd, () => true);
			assert.equal(result.error, undefined);
			return result;
		};
		await run({ op: "link", text: binding });
		await run({ op: "settings", smart: true });
		for (const turn of turns) {
			assert.equal(calls.length, 0);
			await run({ op: "enqueue", binding, turn });
		}
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.equal(calls.length, 1);
		const { usage } = await run({ op: "flush" });
		assert.equal(usage?.queued, 0);
		assert.equal(calls.length, 1);
		for (const mock of blocked) assert.equal(mock.mock.callCount(), 0);
		const { opts, body } = calls[0];
		assert.deepEqual(
			[opts.hostname, opts.port, opts.path, opts.method, opts.agent],
			["127.0.0.1", 11434, "/api/chat", "POST", false],
		);
		const data = JSON.parse(body);
		assert.equal(data.model, "qwen3:1.7b");
		assert.deepEqual(
			JSON.parse(data.messages[1].content),
			turns.map((turn, i) => ({ ...turn, turn: i + 1 })),
		);
		assert.doesNotMatch(body, /session-alpha|device-alpha|shared-alpha/);
		device.stop();
		const { rows } = loadVault(root);
		if (statusCode !== 200) {
			assert.equal(usage?.failures, 1);
			assert.equal(rows.length, 0);
			return;
		}
		assert.deepEqual([usage?.batches, usage?.prompt, usage?.output, usage?.failures], [1, 81, 27, 0]);
		assert.equal(rows.length, 1);
		assert.equal(rows[0].anchor, binding);
		const { current } = rows[0];
		assert.deepEqual([current.scope, current.source, current.text], ["project", place.session, `进展：${fact.text}`]);
		assert.equal(readdirSync(join(root, "events")).filter((x) => x.endsWith(".md")).length, 1);
		const restored = create();
		const list = await restored.run({ ...place, session: "session-beta" }, { op: "list" }, () => true);
		assert.deepEqual(list.items, [current]);
		const other = { session: "session-gamma", project: "device-gamma", worker: false };
		assert.equal((await restored.run(other, { op: "link", text: "shared-gamma" }, () => true)).error, undefined);
		assert.deepEqual((await restored.run(other, { op: "list" }, () => true)).items, []);
	});
