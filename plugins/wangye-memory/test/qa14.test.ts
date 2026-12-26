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
test("隔离服务：Board 并发20写及同版本竞争更新", { timeout: 90000 }, async (t) => {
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
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			await server.host.root(
				async (ctx) => {
					const board = await ctx.get(Board, { session: h.session });
					async function run(command: Command) {
						const { json } = await board.run({ json: JSON.stringify(command) }, ctx);
						const result: Result = JSON.parse(json);
						return result;
					}
					const texts = Array.from({ length: 20 }, (_, i) => `独立并发记录-${i}`);
					const writes = await Promise.all(texts.map((text) => run({ op: "save", scope: "session", text })));
					const initial = await run({ op: "list" });
					assert.equal(initial.error, undefined);
					assert.deepEqual(
						writes.filter((r) => r.error),
						[],
					);
					assert.equal(initial.items.length, 20);
					assert.deepEqual(initial.items.map((i) => i.text).sort(), texts.sort());
					const { id, revision } = initial.items[0];
					const edits = ["并发更新甲", "并发更新乙"];
					const results = await Promise.all(edits.map((text) => run({ op: "update", id, revision, text })));
					assert.equal(results.filter((r) => !r.error).length, 1);
					assert.match(results.find((r) => r.error)?.error ?? "", /版本冲突/);
					const final = await run({ op: "list" });
					assert.equal(final.items.length, 20);
					const item = final.items.find((i) => i.id === id);
					assert.ok(item);
					assert.equal(item.revision, revision + 1);
					assert.equal(item.text, edits[results.findIndex((r) => !r.error)]);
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
