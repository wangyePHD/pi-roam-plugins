import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	owner,
	refused,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Gate } from "../plugin.ts";

async function call(h: TestHarness, tool: "pi_cli" | "research_board", op: "list" | "probe") {
	const count = h.results().length;
	h.respond([
		fauxAssistantMessage(fauxToolCall(tool, { op }), { stopReason: "toolUse" }),
		fauxAssistantMessage("完成"),
	]);
	assert.equal((await h.ask(`合成测试 ${tool} ${op}`, context)).status, "done");
	assert.equal(h.results().length, count + 1);
	const r = h.results().at(-1);
	assert.ok(r);
	assert.equal(r.tool, tool);
	assert.equal(r.isError, false, r.text);
	return JSON.parse(r.text);
}

test("Pi Roam 双插件：权限、注册及离线 RPC 探针", { timeout: 90000 }, async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "qa4-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const copies: string[] = [];
	for (const name of ["wangye-research", "wangye-pi-bridge"]) {
		const src = join(import.meta.dirname, "../..", name),
			dest = join(root, name);
		await mkdir(dest);
		copies.push(dest);
		for (const f of await readdir(src, { withFileTypes: true }))
			if (f.isFile() && (f.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(f.name)))
				await copyFile(join(src, f.name), join(dest, f.name));
	}
	const folder = join(root, "work");
	await mkdir(folder);
	const server = await testServer({ plugins: [...copies, TEST_MODEL_PROVIDER] }, context);
	try {
		const plugins = [builtInPlugin("environments"), ...copies];
		const principal = await owner(server, context);
		await t.test("无工作目录拒绝 list；人不能直接使用 worker Gate", async () => {
			const h = await testHarness(server, { plugins }, context);
			try {
				await server.host.root(
					async (ctx) => {
						await refused(ctx.get(Gate, { session: h.session }));
					},
					context,
					{ principal },
				);
				assert.deepEqual(await call(h, "pi_cli", "list"), { error: "仅限单人会话及已授权本机工作目录" });
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(context);
			}
		});
		const machine = await server.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: ThisDevice.name });
			return until(one.thing, (x) => x !== "", within("ThisDevice", ctx));
		}, context);
		const h = await testHarness(
			server,
			{ plugins, location: { machine: machine as MachineId, folder: ids.folder(folder) } },
			context,
		);
		try {
			await h.held(
				machine,
				(item) => item.granted.has("work") && item.ref.state.value.kind === "live" && item.ref.granted.has("work"),
				within("本机 work", context),
			);
			await t.test("research_board 注册", async () => {
				assert.deepEqual((await call(h, "research_board", "list")).boards, []);
			});
			await t.test("授权本机 pi_cli list", async () => {
				assert.deepEqual(await call(h, "pi_cli", "list"), []);
			});
			await t.test("授权本机 pi_cli probe", async () => {
				assert.deepEqual(await call(h, "pi_cli", "probe"), {
					rpc: true,
					autoresearch: true,
					skill: true,
					modelCalled: false,
				});
			});
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
