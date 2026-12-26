import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("模拟本地模型：runEnd 后手动合批，仅写入项目，不额外调用主模型", { timeout: 90000 }, async (t) => {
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
					.replace("device.start();", "device.checkSession=async()=>true;")
					.replace(
						"const place = { session, project, worker };",
						`project = "simulated" as WorkspaceId;const place = {session,project,worker};`,
					)
					.replace("await projectSlug(root, project)", "null");
				assert.match(isolated, /owner, allowed, false\)/);
				assert.doesNotMatch(isolated, /\.start\(/);
				await writeFile(join(root, file.name), isolated);
				continue;
			}
			await copyFile(join(src, file.name), join(root, file.name));
		}
	}
	await writeFile(
		join(root, "local.ts"),
		`export async function summarizeLocal(turns){if(turns.length!==1||!turns[0].answer.includes('已完成服务端迁移'))throw Error('wrong batch');return {facts:['决策：消息推送方案从轮询切换至 WebSocket'],prompt:182,output:35}}`,
	);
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
					await run({ op: "settings", smart: true });
					const question = "既然实时性最重要，我们最后决定推送消息用 WebSocket 代替轮询。";
					let count = 0;
					h.respond([
						() => {
							count++;
							return fauxAssistantMessage("已完成服务端迁移。");
						},
						() => {
							count++;
							return fauxAssistantMessage("不应调用主模型");
						},
					]);
					assert.equal((await h.ask(question, context)).status, "done");
					for (let i = 0; i < 40 && !(await run({ op: "list" })).usage?.queued; i++)
						await new Promise((r) => setTimeout(r, 50));
					assert.equal((await run({ op: "list" })).usage?.queued, 1);
					const end = await run({ op: "flush" });
					assert.equal(end.usage?.batches, 1);
					assert.equal(end.usage?.prompt, 182);
					assert.equal(end.usage?.output, 35);
					assert.equal(count, 1);
					assert.deepEqual(h.errors, []);
					assert.deepEqual(
						(await run({ op: "list" })).items.map((i) => [i.scope, i.text]),
						[["project", "决策：消息推送方案从轮询切换至 WebSocket"]],
					);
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
