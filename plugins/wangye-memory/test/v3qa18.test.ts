import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
test("临时服务：板端本地项与项目关联在重启后保持", { timeout: 90000 }, async (t) => {
	const root = await mkdtemp(join(tmpdir(), "memory-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of await readdir(src, { withFileTypes: true })) {
		if (file.isFile() && (file.name === "plugin.json" || /\.(?:tsx?|module\.css)$/.test(file.name))) {
			await copyFile(join(src, file.name), join(root, file.name));
		}
	}
	// 仅替换临时插件副本的设备初始化，禁止启动同步。
	const path = join(root, "server.ts");
	const source = await readFile(path, "utf8");
	const offline = source
		.replace(
			"new Device(runtime.value.home, owner, allowed)",
			"new Device(runtime.value.home, owner, allowed, false)",
		)
		.replace("device.start();", "");
	assert.ok(offline.includes("new Device(runtime.value.home, owner, allowed, false)"));
	assert.ok(!offline.includes(".start("));
	await writeFile(path, offline);
	let server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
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
		const run = async (session: typeof a, cmd: Command) =>
			server.host.root(
				async (ctx) => {
					const ref = await ctx.get(Board, { session });
					const r: Result = JSON.parse((await ref.run({ json: JSON.stringify(cmd) }, ctx)).json);
					assert.ok(!r.error, r.error);
					return r;
				},
				context,
				{ principal },
			);
		const link = { op: "link", text: "qa18-shared" } as const;
		assert.equal((await run(a, link)).sync?.project, link.text);
		const saved = await run(a, { op: "save", scope: "project", text: "临时本地项目记录", localOnly: true });
		assert.equal(saved.items.length, 1);
		assert.equal(saved.items[0]?.localOnly, true);
		const list = { op: "list", scope: "project" } as const;
		assert.deepEqual((await run(c, list)).items, []);
		await run(c, link);
		assert.deepEqual((await run(c, list)).items, saved.items);
		const home = server.home;
		server = await server.restart(context);
		assert.equal(server.home, home);
		for (const session of [a, b, c]) {
			const result = await run(session, list);
			assert.equal(result.sync?.project, link.text);
			assert.deepEqual(result.items, saved.items);
		}
	} finally {
		await server.close(context);
	}
});
