import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Device } from "../device.ts";
import type { Command } from "../types.ts";

const turn = { question: "项目索引迁移进度如何", answer: "项目索引迁移已经完成" };
const ok = JSON.stringify({ model: "qwen3:1.7b", done: true, message: { content: '{"facts":[]}' } });
for (const scenario of ["拒绝连接", "HTTP 503", "重定向", "无效 JSON", "分块超长", "超时", "关闭智能提取"]) {
	test(`Device 本机请求${scenario}：不重试、不转发、不回退`, async (t) => {
		const home = mkdtempSync(join(tmpdir(), "cross32-6-"));
		t.after(() => rmSync(home, { recursive: true, force: true }));
		const device = new Device(home, "mock", () => true, false);
		t.after(() => device.stop());
		let external = 0;
		const deny = (): never => {
			external++;
			throw new Error("unexpected network");
		};
		t.mock.method(globalThis, "fetch", deny);
		t.mock.method(https, "request", deny);
		t.mock.method(https, "get", deny);
		t.mock.method(http, "get", deny);
		const deadline = new AbortController();
		const timer = t.mock.method(AbortSignal, "timeout", () => deadline.signal);
		const requests: http.RequestOptions[] = [];
		const bodies: string[] = [];
		t.mock.method(http, "request", (options: http.RequestOptions) => {
			requests.push(options);
			const req = new EventEmitter();
			return Object.assign(req, {
				end(body: string) {
					bodies.push(body);
					if (scenario === "拒绝连接") return req.emit("error", new Error("ECONNREFUSED"));
					if (scenario === "超时" || scenario === "关闭智能提取") {
						options.signal?.addEventListener("abort", () => req.emit("error", options.signal?.reason), {
							once: true,
						});
						return;
					}
					const chunks =
						scenario === "分块超长"
							? [ok, " ".repeat(32768), " ".repeat(32768)]
							: [scenario === "无效 JSON" ? "{broken" : ok];
					const res = Readable.from(chunks.map((s) => Buffer.from(s)));
					req.emit(
						"response",
						Object.assign(res, {
							statusCode: scenario === "重定向" ? 307 : scenario === "HTTP 503" ? 503 : 200,
							headers: { location: "https://outside.invalid/chat" },
						}),
					);
				},
			});
		});
		const run = async (cmd: Command) => {
			const result = await device.run(
				{ session: "test", project: "demo", worker: cmd.op === "enqueue" },
				cmd,
				() => true,
			);
			assert.equal(result.error, undefined);
			return result;
		};
		await run({ op: "link", text: "demo" });
		await run({ op: "settings", smart: true });
		await run({ op: "enqueue", binding: "demo", turn });
		const pending = run({ op: "flush" });
		const cancel = scenario === "关闭智能提取";
		if (cancel || scenario === "超时") {
			await new Promise<void>((resolve) => setImmediate(resolve));
			const signal = requests[0]?.signal;
			assert.ok(signal && !signal.aborted);
			if (cancel) await run({ op: "settings", smart: false });
			else {
				assert.equal(timer.mock.calls[0].arguments[0], 60000);
				deadline.abort(new DOMException("timeout", "TimeoutError"));
			}
			assert.equal(signal.aborted, true);
		}
		const { usage } = await pending;
		assert.equal(external, 0);
		assert.equal(requests.length, 1);
		const { hostname, port, path, method, agent } = requests[0];
		assert.deepEqual([hostname, port, path, method, agent], ["127.0.0.1", 11434, "/api/chat", "POST", false]);
		assert.equal(JSON.parse(bodies[0]).model, "qwen3:1.7b");
		assert.equal(usage?.queued, 0);
		assert.equal(usage?.batches, 0);
		assert.equal(usage?.failures, cancel ? 0 : 1);
	});
}
