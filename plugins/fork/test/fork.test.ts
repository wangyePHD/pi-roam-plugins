import assert from "node:assert/strict";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT, sessionOf, uuidv7, Workspace, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { cut, importPrefix } from "../history.ts";
import { Branches, Transfer } from "../plugin.ts";

it("copies just the selected prefix to a private workspace; source stays unchanged", async (t) => {
	const ctx = withAbortSignal(AbortSignal.timeout(55000), BACKGROUND_CONTEXT);
	const server = await testServer({ plugins: [`${import.meta.dirname}/..`, TEST_MODEL_PROVIDER] }, ctx);
	t.after(() => server.close(BACKGROUND_CONTEXT));
	const person = await owner(server, ctx);
	await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const workspace = await things.pi({}, root);
		const provider = await testModelProvider(server, { workspace, by: person, script: ["One", "Two", "Three"] }, ctx);
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace,
				name: "Fixture",
				by: { kind: "person", person: person.person },
				input: { model: { provider, model: ids.model("faux-thinking"), thinking: "high" } },
			},
			root,
		);
		const session = sessionOf(made.workspace);
		async function ask(id: typeof session, text: string, n: number) {
			const agent = await root.get(SessionControl, { session: id });
			await agent.send({ text, author: person, requestId: uuidv7() }, root);
			for (;;) {
				const result = await agent.answer({ entries: 20 }, root);
				if (result.state === "idle" && result.answers.length >= n) return result.answers.map((a) => a.text);
				await delay(30, undefined, { signal: ctx.abortSignal });
			}
		}
		assert.deepEqual(await ask(session, "A", 1), ["One"]);
		await ask(session, "B", 2);
		async function snapshot(id: typeof session) {
			return (await root.get(Transfer, { session: id })).read({ key: "tail" }, root);
		}
		const original = await snapshot(session);
		const rows = original.entries as EntryRecord[];
		const first = rows.find((r) => r.kind === "pi.assistant")!.model![0]!;
		assert.equal(first.role, "assistant");
		const copy = await server.host.root(
			async (user) =>
				(await user.get(Branches, {})).create(
					{ session, key: `a:${first.timestamp}`, conversation: ROOT_MAIN, title: "Short" },
					user,
				),
			ctx,
			{ principal: person },
		);
		const info = (await root.get(Workspace, { workspace: copy })).info.value;
		assert.ok(info.present && info.private);
		assert.equal(info.parent, workspace);
		assert.equal(info.name, "Short");
		const copied = await snapshot(copy);
		assert.deepEqual(copied.model, original.model);
		assert.deepEqual(copied.location, original.location);
		assert.ok(copied.entries.length < rows.length);
		assert.deepEqual(await ask(copy, "C", 2), ["One", "Two"]);
		const input = rows.find((r) => r.kind === "pi.harness.input")!;
		const branch = await server.host.root(
			async (user) =>
				(await user.get(Branches, {})).create(
					{ session, key: `e:${input.id}`, conversation: ROOT_MAIN, title: "Input only" },
					user,
				),
			ctx,
			{ principal: person },
		);
		const truncated = await snapshot(branch);
		assert.equal((truncated.entries.at(-1) as EntryRecord).kind, input.kind);
		assert.equal(truncated.entries.length, rows.indexOf(input) + 1);
		assert.deepEqual(await snapshot(session), original);
	}, ctx);
});
it("rebase context pointers without task IDs", async () => {
	const entries = [
		{ id: 5, kind: "pi.harness.input", byTaskId: 42 },
		{ id: 9, kind: "pi.compaction", head: 9 },
		{ id: 10, kind: "pi.reset", head: 9, edits: [{ target: 5 }] },
	] as unknown as EntryRecord[];
	assert.equal(cut(entries, "e:5")?.length, 1);
	assert.equal(cut(entries, "e:9"), undefined);
	const drafts: unknown[] = [];
	await importPrefix(entries, async (d) => drafts.push(d) as EntryRecord["id"]);
	assert.deepEqual(drafts, [
		{ kind: "pi.harness.input" },
		{ kind: "pi.compaction", head: "self" },
		{ kind: "pi.reset", head: 2, edits: [{ target: 1 }] },
	]);
});
