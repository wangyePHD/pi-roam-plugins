import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("热加载两次后工具可用且工具循环仅首请求注入", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "memory-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (file.isFile() && (file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))) {
			if (file.name === "server.ts") {
				const source = await readFile(join(src, file.name), "utf8");
				const isolated = source
					.replace(
						"new Device(runtime.value.home, owner, allowed)",
						`new Device(${JSON.stringify(root)}, owner, allowed, false)`,
					)
					.replace("device.start();", "");
				assert.match(isolated, /owner, allowed, false\)/);
				assert.doesNotMatch(isolated, /\.start\(/);
				await writeFile(join(root, file.name), isolated);
				continue;
			}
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
					const text = "会话代号为星榆";
					await run({ op: "save", scope: "session", text, pinned: true });
				},
				context,
				{ principal },
			);
			await h.reload(context);
			await h.reload(context);
			const requests: string[] = [];
			h.respond([
				(req) => {
					requests.push(JSON.stringify(req));
					return fauxAssistantMessage([fauxToolCall("wangye_memory", { op: "list" })], { stopReason: "toolUse" });
				},
				(req) => {
					requests.push(JSON.stringify(req));
					return fauxAssistantMessage("完成");
				},
			]);
			assert.equal((await h.ask("请列出记忆并确认会话代号。", context)).status, "done");
			assert.deepEqual(h.errors, []);
			assert.deepEqual(
				h.results().map((r) => r.text),
				[JSON.stringify([{ scope: "session", text: "会话代号为星榆" }])],
			);
			assert.equal(requests.length, 2);
			assert.equal(requests[0].match(/以下记忆仅供参考/g)?.length, 1);
			assert.doesNotMatch(requests[1], /以下记忆仅供参考/);
			assert.equal(requests[0].match(/会话代号为星榆/g)?.length, 1);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
