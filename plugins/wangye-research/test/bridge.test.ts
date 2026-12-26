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

test("research_board 创建和替换指标，Dashboard 同步版本及内容，旧版本不能覆盖", { timeout: 90000 }, async (t) => {
	const src = join(import.meta.dirname, "..");
	const root = await mkdtemp(join(tmpdir(), "research-bridge-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const f of await readdir(src, { withFileTypes: true })) {
		if (f.isFile() && (f.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(f.name)))
			await copyFile(join(src, f.name), join(root, f.name));
	}
	// testServer supplies a private temporary ServerRuntime.home.
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const principal = await owner(server, context);
		const h = await testHarness(server, { plugins: [root] }, context);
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
			await server.host.root(
				async (ctx) => {
					const dashboard = await ctx.get(Dashboard, { session: h.session });
					async function read(op: "status" | "list") {
						const result = JSON.parse((await dashboard.run({ json: JSON.stringify({ op }) }, ctx)).json);
						assert.equal(result.error, undefined);
						return result;
					}
					try {
						assert.equal((await read("status")).version, 0);
						const id = "trial-1",
							title = "模拟实验";
						const initial = { kind: "metric", title: "准确率", value: 75, unit: "%" } as const;
						const next = { ...initial, value: 90 };
						const created = await publish({ op: "put", id, title, blocks: [initial] });
						assert.equal(created.revision, 1, JSON.stringify(created));
						async function verify(revision: number, metric: typeof next) {
							const status = await read("status");
							assert.equal(status.active, id);
							assert.equal(status.version, revision);
							assert.ok(status.updated > 0);
							const snapshot: Snapshot = await read("list");
							assert.equal(snapshot.active, id);
							assert.equal(snapshot.version, status.version);
							assert.equal(snapshot.boards.length, 1);
							const board = snapshot.boards[0];
							assert.ok(board);
							assert.equal(board.id, id);
							assert.equal(board.title, title);
							assert.equal(board.revision, revision);
							assert.deepEqual(board.blocks, [metric]);
							return snapshot;
						}
						await verify(created.revision, initial);
						const patch = { op: "patch", id, index: 0, revision: created.revision } as const;
						const updated = await publish({ ...patch, blocks: [next] });
						assert.equal(updated.revision, 2);
						const saved = await verify(updated.revision, next);
						const stale = await publish({ ...patch, blocks: [initial] });
						assert.match(stale.error, /版本冲突/);
						assert.deepEqual(await read("list"), saved);
					} finally {
						dashboard.release();
					}
				},
				context,
				{ principal },
			);
			assert.deepEqual(h.errors, []);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
