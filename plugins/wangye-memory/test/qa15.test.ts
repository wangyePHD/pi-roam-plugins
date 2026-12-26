import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("双会话：全局共享、会话隔离", { timeout: 90000 }, async (t) => {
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
		const a = await testHarness(server, { plugins: [root] }, context);
		try {
			const b = await testHarness(server, { plugins: [root] }, context);
			try {
				assert.notEqual(a.session, b.session);
				await server.host.root(
					async (ctx) => {
						async function client(session: typeof a.session) {
							const board = await ctx.get(Board, { session });
							return async (cmd: Command) => {
								const result: Result = JSON.parse((await board.run({ json: JSON.stringify(cmd) }, ctx)).json);
								assert.ok(!result.error, result.error);
								return result.items.map((i) => `${i.scope}:${i.text}`).sort();
							};
						}
						const A = await client(a.session),
							B = await client(b.session);
						await A({ op: "save", scope: "global", text: "共享代号松林" });
						await A({ op: "save", scope: "session", text: "私人代号青竹" });
						await B({ op: "save", scope: "session", text: "私人代号白云" });
						await B({ op: "save", scope: "global", text: "共享代号海风" });
						const shared = ["global:共享代号松林", "global:共享代号海风"];
						for (const cmd of [{ op: "list" }, { op: "search", text: "代号" }] as const) {
							assert.deepEqual(await A(cmd), [...shared, "session:私人代号青竹"].sort());
							assert.deepEqual(await B(cmd), [...shared, "session:私人代号白云"].sort());
						}
					},
					context,
					{ principal },
				);
			} finally {
				await b.close(context);
			}
		} finally {
			await a.close(context);
		}
	} finally {
		await server.close(context);
	}
});
