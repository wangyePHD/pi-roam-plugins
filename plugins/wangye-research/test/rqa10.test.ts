import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Dashboard } from "../plugin.ts";
import type { Cmd, Snapshot } from "../types.ts";

test("多标签切换、删除重建、防重放与重启", { timeout: 120000 }, async (t) => {
	const src = join(import.meta.dirname, "..");
	const root = await mkdtemp(join(tmpdir(), "research-rqa10-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const f of await readdir(src, { withFileTypes: true })) {
		if (f.isFile() && (f.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(f.name)))
			await copyFile(join(src, f.name), join(root, f.name));
	}
	// testServer supplies a private temporary ServerRuntime.home.
	let server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		let saved: Snapshot;
		const h = await testHarness(server, { plugins: [root] }, context);
		const session = h.session;
		try {
			async function publish({ blocks, ...cmd }: Cmd) {
				const tool = "research_board";
				h.respond([
					fauxAssistantMessage(fauxToolCall(tool, { ...cmd, blocks: JSON.stringify(blocks) }), {
						stopReason: "toolUse",
					}),
					fauxAssistantMessage("完成"),
				]);
				assert.equal((await h.ask(`合成实验：${cmd.op}`, context)).status, "done");
				const r = h.results().at(-1);
				assert.ok(r);
				assert.equal(r.tool, tool);
				assert.equal(r.isError, false, r.text);
				return JSON.parse(r.text);
			}
			const note = (text: string) => ({ kind: "text" as const, title: "记录", text });
			const put = (id: string) => publish({ op: "put", id, title: `试验${id}`, blocks: [note(id)] });
			await t.test("创建三个标签，切换不改变内容版本", async () => {
				for (const id of ["a", "b", "c"]) assert.equal((await put(id)).active, id);
				const shown = await publish({ op: "show", id: "a" });
				assert.equal(shown.active, "a");
				assert.equal(shown.revision, 1);
				assert.equal(shown.version, 4);
			});
			await t.test("追加及局部替换，重复提交被拒绝", async () => {
				const append: Cmd = { op: "append", id: "a", revision: 1, blocks: [note("中"), note("尾")] };
				assert.equal((await publish(append)).revision, 5);
				assert.match((await publish(append)).error, /版本冲突/);
				const patch: Cmd = { op: "patch", id: "a", revision: 5, index: 1, blocks: [note("新")] };
				assert.equal((await publish(patch)).revision, 6);
				assert.match((await publish(patch)).error, /版本冲突/);
				assert.deepEqual((await publish({ op: "read", id: "a" })).blocks, [note("a"), note("新"), note("尾")]);
			});
			await t.test("移除后台与当前标签，重建后旧版本无法删除", async () => {
				const remove: Cmd = { op: "remove", id: "b", revision: 2 };
				assert.equal((await publish(remove)).active, "a");
				assert.equal((await publish({ op: "show", id: "c" })).active, "c");
				assert.equal((await publish({ op: "remove", id: "c", revision: 3 })).active, "a");
				assert.equal((await put("b")).revision, 10);
				assert.match((await publish(remove)).error, /版本冲突/);
				const list = await publish({ op: "list" });
				assert.equal(list.active, "b");
				assert.equal(list.version, 10);
				assert.deepEqual(list.boards, [
					{ id: "a", title: "试验a", revision: 6, count: 3 },
					{ id: "b", title: "试验b", revision: 10, count: 1 },
				]);
			});
			saved = {
				version: 10,
				active: "b",
				boards: [await publish({ op: "read", id: "a" }), await publish({ op: "read", id: "b" })],
			};
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
		await t.test("重启服务，Dashboard 恢复完整快照", async () => {
			server = await server.restart(context);
			const principal = await owner(server, context);
			await server.host.root(
				async (ctx) => {
					const dashboard = await ctx.get(Dashboard, { session });
					try {
						const r = await dashboard.run({ json: JSON.stringify({ op: "list" }) }, ctx);
						assert.deepEqual(JSON.parse(r.json), saved);
					} finally {
						dashboard.release();
					}
				},
				context,
				{ principal },
			);
		});
	} finally {
		await server.close(context);
	}
});
