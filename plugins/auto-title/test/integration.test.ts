import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { Board, defaults } from "../plugin.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("隔离服务、真实工作进程和模拟模型：首轮、切题、手动保护", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "title-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of ["plugin.json", "plugin.ts", "worker.ts", "title.ts", "server.ts", "web.tsx"])
		await copyFile(join(src, file), join(root, file));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const principal = await owner(server, context);
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			await server.host.root(
				async (ctx) => {
					const board = await ctx.get(Board, {});
					assert.deepEqual(await board.read({}, ctx), defaults);
					const here = await ctx.get(Workspace, { workspace: h.workspace });
					const ask = async (text: string) => {
						h.respond([fauxAssistantMessage([fauxText("已完成，下面是具体说明。")])]);
						assert.equal((await h.ask(text, context)).status, "done");
					};
					async function expectTitle(name: string) {
						for (let i = 0; i < 80 && here.info.value.name !== name; i++) await delay(50);
						assert.deepEqual(h.errors, []);
						assert.equal(here.info.value.name, name);
					}
					// testHarness starts a named fixture ("Agent"), without pi.sessions' native first-message worker.
					const first = "请帮我排查 Redis 缓存过期问题";
					await ask(first);
					await delay(100);
					await here.setName!({ name: first }, ctx);
					await expectTitle("排查 Redis 缓存过期问题");
					await ask("换个话题：优化数据库索引性能");
					await expectTitle("优化数据库索引性能");
					await board.save({ ...defaults, mode: "custom", model: "faux-1" }, ctx);
					h.respond([
						fauxAssistantMessage([fauxText("这是模拟答复")]),
						fauxAssistantMessage([fauxText("数据库连接池性能调优")]),
					]);
					assert.equal((await h.ask("换个话题：改进服务端连接管理", context)).status, "done");
					await expectTitle("数据库连接池性能调优");
					await here.setName!({ name: "保留我的标题" }, ctx);
					await ask("换个话题：分析服务器磁盘空间");
					await delay(300);
					await expectTitle("保留我的标题");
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
