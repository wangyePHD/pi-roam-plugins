import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";
import { Board } from "../plugin.ts";
import type { Command, Result } from "../types.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("多轮注入不累积，删除后历史无残留", { timeout: 90000 }, async (t) => {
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
						assert.ok(!result.error, `${command.op}: ${result.error}`);
						return result;
					}
					const list = async () => (await run({ op: "list" })).items;
					assert.deepEqual(await list(), []);
					assert.equal((await run({ op: "settings", enabled: true })).enabled, true);
					const text = "临时代号青竹QA17";
					await run({ op: "save", scope: "session", text, pinned: true });
					async function turn(n: number) {
						let seen = "";
						h.respond([
							(req) => {
								seen = JSON.stringify(req);
								return fauxAssistantMessage([fauxText(`收到第${n}轮`)]);
							},
						]);
						assert.equal((await h.ask(`第${n}轮，临时代号是什么？`, context)).status, "done");
						assert.deepEqual(h.errors, []);
						assert.ok(seen.includes(`第${n}轮`));
						if (n > 1) assert.ok(seen.includes("收到第1轮"));
						return seen.split(text).length - 1;
					}
					assert.equal(await turn(1), 1);
					assert.equal(await turn(2), 1);
					const saved = (await list()).find((item) => item.text === text);
					assert.ok(saved);
					await run({ op: "forget", id: saved.id, revision: saved.revision });
					assert.ok(!(await list()).some((item) => item.text === text));
					assert.equal(await turn(3), 0);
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
