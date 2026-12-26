import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, TEST_MODEL_PROVIDER, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("临时服务：两个真实项目中的三会话分享与隔离", { timeout: 90000 }, async (t) => {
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

		const [a, b, c] = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person" as const, person: principal.person };
			const project = async (name: string) =>
				(
					await makeWorkspace(
						things,
						Project,
						{ workspace: pi, name, input: { folder: root, model: null }, by },
						ctx,
					)
				).workspace;
			const session = async (workspace: WorkspaceId, name: string) =>
				sessionOf(
					(
						await makeWorkspace(
							things,
							SessionWorkspace,
							{ workspace, name, input: { model: null, location: null }, by },
							ctx,
						)
					).workspace,
				);
			const x = await project("X"),
				y = await project("Y");
			return [await session(x, "A"), await session(x, "B"), await session(y, "C")] as const;
		}, context);
		await server.host.root(
			async (ctx) => {
				const run = async (session: typeof a, cmd: Command) => {
					const ref = await ctx.get(Board, { session });
					const r: Result = JSON.parse((await ref.run({ json: JSON.stringify(cmd) }, ctx)).json);
					assert.ok(!r.error, r.error);
					return r.items.map((i) => i.text);
				};
				await run(a, { op: "capture", text: "项目采用蓝杉框架。" });
				await run(a, { op: "save", scope: "session", text: "本地秘密标记" });
				assert.deepEqual(await run(b, { op: "recall" }), ["项目采用蓝杉框架"]);
				assert.deepEqual(await run(c, { op: "recall" }), []);
			},
			context,
			{ principal },
		);
	} finally {
		await server.close(context);
	}
});
