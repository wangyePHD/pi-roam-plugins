import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT, sessionOf, uuidv7, Workspace, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";

import { Board, defaults, Manual } from "../plugin.ts";

it("native first message followed by automatic title, without test-driven rename", async (t) => {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
	const src = fileURLToPath(new URL("../", import.meta.url));
	const root = await mkdtemp(join(tmpdir(), "title-fixture-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of ["plugin.json", "plugin.ts", "worker.ts", "title.ts", "server.ts", "web.tsx"])
		await copyFile(join(src, file), join(root, file));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	t.after(() => server.close(BACKGROUND_CONTEXT));
	const person = await owner(server, ctx);
	await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const provider = await testModelProvider(server, { workspace, by: person, script: ["One", "Two", "Three"] }, ctx);
		const make = () =>
			makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace,
					name: "Fixture",
					by: { kind: "person", person: person.person },
					input: {
						nameFromFirstMessage: true,
						model: { provider, model: ids.model("faux-thinking"), thinking: "high" },
					},
				},
				root,
			);
		const session = sessionOf((await make()).workspace);
		async function ask(id: typeof session, text: string, n: number) {
			const agent = await root.get(SessionControl, { session: id });
			await server.host.root(
				async (user) => {
					const ref = await user.get(AgentConversation, { session: id, conversation: ROOT_MAIN });
					await ref.submit!({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, user);
				},
				ctx,
				{ principal: person },
			);
			for (;;) {
				const result = await agent.answer({ entries: 20 }, root);
				if (result.state === "idle" && result.answers.length >= n) return result.answers.map((a) => a.text);
				await delay(30, undefined, { signal: ctx.abortSignal });
			}
		}

		const ref = await root.get(Workspace, { workspace: session });
		await ask(session, "看一下小米的股价", 1);
		for (let i = 0; i < 50 && ref.info.value.name !== "小米股价"; i++) await delay(50);
		assert.equal(ref.info.value.name, "小米股价");
		await ref.setName!({ name: "看一下小米的股价" }, root);
		const again = () =>
			server.host.root(async (u) => (await u.get(Manual, { session })).regenerate({}, u), ctx, {
				principal: person,
			});
		assert.deepEqual(await again(), { changed: true, name: "小米股价" });
		assert.deepEqual(await again(), { changed: false, name: "小米股价" });
		await delay(100);
		assert.equal(ref.info.value.name, "小米股价");
		const enabled = (value: boolean) =>
			server.host.root(async (u) => (await u.get(Board, {})).save({ ...defaults, enabled: value }, u), ctx, {
				principal: person,
			});
		await enabled(false);
		const other = sessionOf((await make()).workspace);
		const old = await root.get(Workspace, { workspace: other });
		await ask(other, "排查服务器连接失败问题", 1);
		await delay(250);
		assert.equal(String(old.info.value.name), "排查服务器连接失败问题");
		await enabled(true);
		await ask(other, "进一步检查具体原因", 2);
		for (let i = 0; i < 50 && old.info.value.name !== "服务器连接失败"; i++) await delay(50);
		assert.equal(old.info.value.name, "服务器连接失败");
	}, ctx);
});
