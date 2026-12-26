import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, person, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Board, Bridge, Library } from "../plugin.ts";

const src = fileURLToPath(new URL("../", import.meta.url));
test("身份准入", { timeout: 90000 }, async (t) => {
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
			const guest = await person(server, { name: "guest20" }, context);
			const worker = { kind: "worker", session: h.session } as const;
			const access = (who: PiRoamPrincipal, api: typeof Bridge | typeof Board, id = principal.person) =>
				server.host.root(
					async (ctx) => {
						const endpoint =
							api === Board
								? await ctx.get(Board, { session: h.session })
								: await ctx.get(Bridge, { session: h.session });
						const response = await endpoint.run({ json: JSON.stringify({ op: "list", id }) }, ctx);
						return JSON.parse(response.json);
					},
					context,
					{ principal: who },
				);
			const library = (who: PiRoamPrincipal, cmd: unknown) =>
				server.host.root(
					async (ctx) => {
						const ref = await ctx.get(Library, {});
						try {
							return JSON.parse((await ref.run({ json: JSON.stringify(cmd) }, ctx)).json);
						} finally {
							ref.release();
						}
					},
					context,
					{ principal: who },
				);
			assert.deepEqual((await library(principal, { op: "list" })).records, []);
			await assert.rejects(library(worker, { op: "list" }));
			await assert.rejects(library(guest, { op: "list" }));
			assert.deepEqual((await access(principal, Board)).items, []);
			assert.equal((await access(worker, Bridge)).error, undefined);
			assert.equal((await access(worker, Bridge, guest.person)).error, "仅限单人 Pi 的所有者会话");
			await assert.rejects(access(guest, Board), /owner|denied|forbidden/i);
			await assert.rejects(access(principal, Bridge), /Worker only/i);
			await assert.rejects(access(guest, Bridge), /Worker only/i);
			await assert.rejects(
				access({ ...worker, session: crypto.randomUUID() as typeof h.session }, Bridge),
				/Worker only/i,
			);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});
