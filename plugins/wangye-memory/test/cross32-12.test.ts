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
test("同问多轮：空库不注入，命中每轮仅首请求注入，闲聊跳过", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "cross32-12-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const tempHome = await mkdtemp(join(root, "home-"));
	// Stub transports in the fixture itself so the isolated plugin loader cannot reach a model or remote.
	const mocks = new Map([
		["local.ts", 'export async function summarizeLocal(){throw Error("unexpected summary")}'],
		["semantic.ts", "export async function indexChanges(){}; export async function rerank(_,items){return items}"],
		["sync.ts", 'export async function syncRepo(){throw Error("unexpected sync")}'],
	]);
	const source = await readFile(join(src, "server.ts"), "utf8");
	const deviceInit = "new Device(runtime.value.home, owner, allowed)";
	assert.ok(source.includes(deviceInit));
	mocks.set("server.ts", source.replace(deviceInit, `new Device(${JSON.stringify(tempHome)},'mock',()=>true,false)`));
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (!file.isFile() || !(file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))) continue;
		const mock = mocks.get(file.name);
		if (mock) await writeFile(join(root, file.name), mock);
		else await copyFile(join(src, file.name), join(root, file.name));
	}
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	t.after(() => server.close(context));
	const principal = await owner(server, context);
	const h = await testHarness(server, { plugins: [root] }, context);
	t.after(() => h.close(context));
	await server.host.root(
		async (ctx) => {
			const board = await ctx.get(Board, { session: h.session });
			async function run(c: Command) {
				const { json } = await board.run({ json: JSON.stringify(c) }, ctx);
				const result: Result = JSON.parse(json);
				assert.equal(result.error, undefined);
				return result;
			}
			const question = "请核对本次会话代号。";
			const text = "会话代号为云雀五号";
			const requests: string[] = [];
			const reply = (req: unknown) => {
				requests.push(JSON.stringify(req));
				return fauxAssistantMessage("核对完毕。");
			};
			const tool = (req: unknown) => {
				requests.push(JSON.stringify(req));
				return fauxAssistantMessage([fauxToolCall("wangye_memory", { op: "search", text: "zzznomatchxyz" })], {
					stopReason: "toolUse",
				});
			};
			h.respond([reply, tool, reply, tool, reply, reply, reply]);
			assert.equal((await h.ask(question, context)).status, "done");
			assert.equal(requests.length, 1);
			assert.ok(!requests[0].includes("以下记忆仅供参考"));
			await run({ op: "save", scope: "session", text, pinned: true });
			for (const input of [question, question, "谢谢！", question])
				assert.equal((await h.ask(input, context)).status, "done");
			assert.deepEqual(h.errors, []);
			const expected = [0, 1, 0, 1, 0, 0, 1];
			assert.deepEqual(
				requests.map((r) => r.split("以下记忆仅供参考").length - 1),
				expected,
			);
			const { usage } = await run({ op: "list" });
			assert.ok(usage);
			assert.equal(usage.injections, 3);
			assert.equal(usage.skipped, 3);
		},
		context,
		{ principal },
	);
});
