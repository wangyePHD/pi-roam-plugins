import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as bg,
	idOf,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Side } from "../plugin.ts";

for (const native of [false, true])
	it(`isolated parallel generation, cancellation, privacy and reload (${native ? "task" : "direct"})`, async (t) => {
		const ctx = withAbortSignal(AbortSignal.timeout(70000), bg);
		const dir = await mkdtemp(join(tmpdir(), "side-chat-check-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const root = join(dir, "side-chat"),
			fake = join(dir, "faux-model-provider");
		await cp(TEST_MODEL_PROVIDER, fake, { recursive: true });
		await copyFile(join(import.meta.dirname, "fixture.txt"), join(fake, "worker.ts"));
		await cp(join(import.meta.dirname, ".."), root, {
			recursive: true,
			filter: (s) => !s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith(".git"),
		});
		// Exercise the production revision-bound route with the same offline provider.
		if (native) {
			const file = join(root, "direct.ts");
			const code = await readFile(file, "utf8");
			assert.ok(code.includes("pi.test-model-provider.faux"));
			await writeFile(file, code.replaceAll("pi.test-model-provider.faux", "never.faux"));
		}
		let server = await testServer({ plugins: [root], shipped: [fake] }, ctx);
		t.after(() => server.close(bg));
		const who = await owner(server, ctx);
		const { session, provider } = await server.host.root(async (c) => {
			const things = await c.get(Things, {});
			const workspace = await things.pi({}, c);
			const provider = await testModelProvider(server, { by: who, workspace }, ctx);
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{
					workspace,
					name: "Side chat sandbox",
					by: { kind: "person", person: who.person },
					input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
				},
				c,
			);
			return { session: sessionOf(made.workspace), provider };
		}, ctx);
		const params = { session, conversation: ROOT_MAIN };
		const user = await server.client(who, ctx);
		await user.root(async (c) => {
			const feed = withTicks(await c.get(AgentConversation, params), "send", "read")!;
			const list = await c.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const row = (await until(list.list, (r) => r.rows.length > 0, ctx)).rows[0]!;
			const agent = await c.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row)! });
			const ref = withTicks(await c.get(Side, params), "read", "send", "stop")!;
			const state = () => until(ref.thread, () => true, c);
			const ask = (question: string, choice = "", id: string = uuidv7()) =>
				ref.ask({ id, question, provider, choice }, c);
			const main = () => feed.entries({ limit: 100 }, c);
			const models = await ref.models({}, c);
			assert.equal(models.current, "faux-1");
			assert.equal(models.provider, provider);
			if (!native) assert.ok(models.models.includes("faux-thinking"), JSON.stringify(models));
			await feed.submit({ parts: ["MAIN_PENDING"], requestId: uuidv7(), whenBusy: "followUp" }, c);
			await until(feed.view, (v) => JSON.stringify(v).includes("MAIN_PENDING"), c);
			await until(agent.conversations, (v) => v.rows[0]?.run.kind === "busy", c);
			const before = await main();
			const first = uuidv7();
			await ask("SIDE_FIRST", native ? "" : "faux-thinking", first);
			const result = await state();
			const received = result.turns[0];
			assert.equal(received?.status, "done", JSON.stringify(result));
			assert.equal(received.answer, `${native ? "faux-1" : "faux-thinking"}:true:false:true:busy`);
			assert.deepEqual(await main(), before);
			await ask("do not duplicate", "", first);
			assert.equal((await state()).turns.length, 1);
			const slowId = uuidv7();
			const active = ask("SLOW", "", slowId);
			await until(ref.thread, (v) => v.turns.at(-1)?.status === "running" && !!v.turns.at(-1)?.answer, c);
			assert.equal((await until(agent.conversations, () => true, c)).rows[0]?.run.kind, "busy");
			await ref.cancel({ id: "not-mine" }, c);
			await ref.cancel({ id: slowId }, c);
			await active;
			assert.equal((await state()).turns.at(-1)?.status, "stopped");
			assert.deepEqual(await main(), before);
			await until(feed.view, (v) => JSON.stringify(v).includes("MAIN_FINISHED"), c);
			await until(agent.conversations, (v) => v.rows[0]?.run.kind === "idle", c);
			const complete = await main();
			const settings = await until(agent.settings, () => true, c);
			await ask("FOLLOWUP");
			const updated = await state();
			assert.ok(updated.snapshot > result.snapshot);
			assert.equal(updated.turns.at(-1)?.answer, "faux-1:true:true:true:idle");
			await ref.refresh({}, c);
			assert.ok((await state()).snapshot > result.snapshot);
			await ask("REFRESHED");
			assert.equal((await state()).turns.at(-1)?.answer, "faux-1:true:true:true:idle");
			await ask("TRY_TOOL");
			assert.equal((await state()).turns.at(-1)?.status, "blocked");
			assert.deepEqual(await main(), complete);
			assert.equal(agent.main.value, ROOT_MAIN);
			assert.equal(agent.model.value?.model, "faux-1");
			assert.deepEqual(
				(await until(agent.conversations, () => true, c)).rows.map((x) => [x.conversation, x.run.kind]),
				[[ROOT_MAIN, "idle"]],
			);
			assert.equal((await until(agent.subagents, () => true, c)).rows.length, 0);
			assert.deepEqual(await until(agent.settings, () => true, c), settings);
			await assert.rejects(ref.ask({ id: uuidv7(), question: "other provider", provider: "bogus", choice: "" }, c));
		}, ctx);
		for (const role of ["viewer", "participant"] as const) {
			const outsider = await person(server, { name: role, in: [session], role }, ctx);
			await (await server.client(outsider, ctx)).root(async (c) => {
				const ref = await c.get(Side, params);
				assert.equal((await until(withTicks(ref, "read")!.thread, () => true, c)).turns.length, 0);
				assert.equal(!!withTicks(ref, "send"), role === "participant");
			}, ctx);
		}
		assert.deepEqual(server.errors, []);
		server = await server.restart(ctx);
		await (await server.client(who, ctx)).root(async (c) => {
			const ref = withTicks(await c.get(Side, params), "read", "send")!;
			assert.equal((await until(ref.thread, () => true, c)).turns.length, 5);
			await ref.clear({}, c);
			const cleared = await until(ref.thread, (v) => v.turns.length === 0, c);
			assert.equal(cleared.snapshot, 0);
		}, ctx);
		assert.deepEqual(server.errors, []);
	});
