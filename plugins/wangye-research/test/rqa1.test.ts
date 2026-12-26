import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import { owner, person, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Dashboard, Publisher } from "../plugin.ts";
import type { Cmd, Snapshot } from "../types.ts";

test("真实远程接口调用方隔离", { timeout: 90000 }, async (t) => {
	const src = join(import.meta.dirname, "..");
	const root = await mkdtemp(join(tmpdir(), "research-rqa1-"));
	try {
		for (const f of await readdir(src, { withFileTypes: true }))
			if (f.isFile() && (f.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(f.name)))
				await copyFile(join(src, f.name), join(root, f.name));
		const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
		try {
			const me = await owner(server, context);
			const a = await testHarness(server, { plugins: [root] }, context);
			try {
				const b = await testHarness(server, { plugins: [root] }, context);
				try {
					assert.notEqual(a.session, b.session);
					const worker = (session: SessionId) => ({ kind: "worker", session }) as const;
					const guest = await person(server, { name: "模拟访客" }, context);
					function call(
						principal: PiRoamPrincipal,
						remote: typeof Publisher | typeof Dashboard,
						session: SessionId,
						cmd: Cmd | { op: "status" },
					) {
						return server.host.root(
							async (ctx) => {
								const ref = await ctx.get(remote, { session });
								try {
									return JSON.parse((await ref.run({ json: JSON.stringify(cmd) }, ctx)).json);
								} finally {
									ref.release();
								}
							},
							context,
							{ principal },
						);
					}
					const put: Cmd = {
						op: "put",
						id: "same",
						title: "合成样本",
						blocks: [{ kind: "metric", title: "指标", value: 42 }],
					};
					const list = { op: "list" } as const;
					const remove = { op: "remove", id: "same", revision: 1 } as const;
					const snapshot = (): Promise<Snapshot> => call(me, Dashboard, b.session, list);
					assert.equal((await call(worker(b.session), Publisher, b.session, put)).revision, 1);
					const saved = await snapshot();
					assert.deepEqual(saved.boards[0]?.blocks, put.blocks);
					await t.test("worker 仅能读取本会话", async () => {
						assert.deepEqual((await call(worker(a.session), Publisher, a.session, list)).boards, []);
						assert.deepEqual(
							await call(worker(b.session), Publisher, b.session, { op: "read", id: put.id }),
							saved.boards[0],
						);
					});
					for (const [label, principal, remote] of [
						["跨会话 worker → Publisher", worker(a.session), Publisher],
						["同会话 worker → Dashboard", worker(b.session), Dashboard],
						["owner → Publisher", me, Publisher],
						["访客 → Publisher", guest, Publisher],
						["访客 → Dashboard", guest, Dashboard],
					] as const) {
						await t.test(label, async () => {
							for (const cmd of [list, remove])
								await assert.rejects(call(principal, remote, b.session, cmd), { code: "forbidden" });
							assert.deepEqual(await snapshot(), saved);
						});
					}
					await t.test("owner 不可借 Dashboard 调用发布操作", async () => {
						for (const op of ["put", "patch", "append", "read"] as const)
							assert.deepEqual(await call(me, Dashboard, b.session, { ...put, op, index: 0, revision: 1 }), {
								error: "仅限单人环境的当前会话",
							});
						assert.deepEqual(await snapshot(), saved);
					});
					await t.test("owner 可经 Dashboard 管理看板", async () => {
						assert.equal((await call(me, Dashboard, b.session, { op: "status" })).version, 1);
						assert.deepEqual((await call(me, Dashboard, b.session, remove)).boards, []);
						assert.equal((await snapshot()).version, 2);
					});
					await t.test("会话共享后，编辑者仍无权访问，单人权限同步失效", async () => {
						const editor = await person(server, { name: "模拟编辑者", in: [b.session] }, context);
						for (const remote of [Dashboard, Publisher])
							await assert.rejects(call(editor, remote, b.session, list), { code: "forbidden" });
						const refused = { error: "仅限单人环境的当前会话" };
						assert.deepEqual(await snapshot(), refused);
						assert.deepEqual(await call(worker(b.session), Publisher, b.session, put), refused);
					});
				} finally {
					await b.close(context);
				}
			} finally {
				await a.close(context);
			}
		} finally {
			await server.close(context);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
