import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("隔离服务：Board 增删改查、工作进程提示注入与用户偏好抽取", { timeout: 90000 }, async (t) => {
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
					await run({ op: "save", scope: "session", text });
					const saved = (await list()).find((item) => item.text === text);
					assert.ok(saved);
					assert.equal(saved.scope, "session");
					const edited = "会话代号为青竹";
					await run({ op: "update", id: saved.id, revision: saved.revision, text: edited, pinned: true });
					const updated = (await run({ op: "search", text: "青竹" })).items.find((item) => item.id === saved.id);
					assert.ok(updated);
					assert.equal(updated.text, edited);
					assert.equal(updated.pinned, true);
					assert.ok(updated.revision > saved.revision);

					// The edited value occurs neither in the user message nor in the faux response.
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
					assert.ok(seen.includes(edited), "模型未收到置顶记忆");
					const captured = async () =>
						(await list()).find((item) => item.scope === "global" && item.text === preference);
					for (let i = 0; i < 80 && !(await captured()); i++) await delay(50);
					assert.ok(await captured(), "用户偏好未自动写入全局记忆");
					await run({ op: "forget", id: updated.id, revision: updated.revision });
					assert.ok(!(await list()).some((item) => item.id === updated.id));
					assert.ok(await captured());
					assert.deepEqual(h.errors, []);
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
