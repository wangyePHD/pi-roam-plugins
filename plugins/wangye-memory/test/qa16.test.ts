import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("隔离服务：禁用后不注入、不提取", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "memory-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (file.isFile() && (file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))) {
			await copyFile(join(src, file.name), join(root, file.name));
		}
	}
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const principal = await owner(server, context);
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			await server.host.root(
				async (ctx) => {
					const board = await ctx.get(Board, { session: h.session });
					async function run(command: Command) {
						const { json } = await board.run({ json: JSON.stringify(command) }, ctx);
						const result: Result = JSON.parse(json);
						assert.ok(!result.error, `${command.op}: ${result.error}`);
						return result;
					}
					const list = async () => (await run({ op: "list" })).items;
					assert.deepEqual(await list(), []);
					assert.equal((await run({ op: "settings", enabled: true })).enabled, true);
					const text = "会话代号为松林";
					await run({ op: "save", scope: "session", pinned: true, text });
					const before = await list();
					assert.equal(before.length, 1);
					assert.equal((await run({ op: "settings", enabled: false })).enabled, false);
					const preference = "我偏好简体中文回答";
					let seen = "";
					h.respond([
						(req) => {
							seen = JSON.stringify(req);
							return fauxAssistantMessage([fauxText("好的。")]);
						},
					]);
					assert.equal((await h.ask(`${preference}。会话代号是什么？`, context)).status, "done");
					assert.deepEqual(h.errors, []);
					assert.ok(seen.includes(preference));
					assert.ok(!seen.includes(text), "禁用后仍注入置顶记忆");
					for (let i = 0; i < 20; i++) {
						await delay(50);
						assert.deepEqual(await list(), before, "禁用后记忆库发生变化");
					}
					assert.deepEqual(h.errors, []);
					await run({ op: "settings", enabled: true });
					const tool = (args: Record<string, string>) =>
						fauxAssistantMessage([fauxToolCall("wangye_memory", args)], { stopReason: "toolUse" });
					h.respond([
						tool({ op: "capture" }),
						tool({ op: "save", text: "不要保存" }),
						fauxAssistantMessage("收到"),
					]);
					await h.ask("不要保存，不要回填本会话历史。", context);
					assert.deepEqual(await list(), before);
					h.respond([tool({ op: "capture" }), fauxAssistantMessage("已完成")]);
					await h.ask("请回填本会话历史", context);
					assert.ok((await list()).some((i) => i.text === preference));
				},
				context,
				{ principal },
			);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
