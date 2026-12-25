import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Bridge, Todos } from "../plugin.ts";

it("personal stores, concurrent clients, version conflict, order, undo and restart", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "tswy-todo-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) => !s.endsWith("node_modules") && !s.endsWith("/test"),
	});
	let server = await testServer({ plugins: [root], shipped: [TEST_MODEL_PROVIDER] }, ctx);
	t.after(() => server.close(ctx));
	const who = await owner(server, ctx);
	const { session, workspace } = await server.host.root(async (c) => {
		const things = await c.get(Things, {});
		const workspace = await things.pi({}, c);
		const provider = await testModelProvider(server, { by: who, workspace }, ctx);
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace,
				name: "Todo lab",
				by: { kind: "person", person: who.person },
				input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
			},
			c,
		);
		return { session: sessionOf(made.workspace), workspace };
	}, ctx);
	const client = await server.client(who, ctx),
		other = await server.client(who, ctx);
	await client.root(async (c) => {
		const a = await c.get(Todos, {});
		await a.grant({ session, enable: true }, c);
		await until(a.grants, (g) => g.includes(session), c);
		await other.root(async (d) => {
			const b = await d.get(Todos, {});
			const input = (i: number) => ({
				request: `r${i}`,
				items: [{ title: `todo ${i}`, session }],
				via: "manual" as const,
			});
			await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a.add(input(i), c) : b.add(input(i), d))));
			const list = await until(b.list, (l) => l.length >= 20, d);
			assert.equal(list.length, 20);
			const x = list[0]!,
				y = list.at(-1)!;
			assert.equal((await b.add(input(1), d)).length, 1);
			await a.move({ id: y.id, before: x.id }, c);
			await until(b.list, (l) => l[0]?.id === y.id, d);
			const results = await Promise.allSettled([
				a.edit({ id: x.id, version: 1, patch: { title: "edited" } }, c),
				b.complete({ id: x.id, version: 1, done: true }, d),
			]);
			assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
			const key = { id: x.id, version: 2 };
			await a.remove(key, c);
			await until(b.list, (l) => l.length === 19, d);
			await b.undo(key, d);
			await until(a.list, (l) => l.length === 20, c);
		}, ctx);
		const outsider = await person(server, { name: "other", in: [session], role: "viewer" }, ctx);
		await (await server.client(outsider, ctx)).root(async (v) => {
			const r = await v.get(Todos, {});
			assert.deepEqual(await until(r.list, () => true, v), []);
			await assert.rejects(v.get(Bridge, {}));
		}, ctx);
		await assert.rejects(a.grant({ session, enable: true }, c));
		const parent = await c.get(Workspace, { workspace });
		await withTicks(parent, "move")!.archiveWorkspace({ workspace: session, archived: true }, c);
		const [linked] = await until(a.list, (l) => l.length === 20, c);
		assert.equal(linked?.session, session);
		await a.complete({ id: linked!.id, version: linked!.version, done: true }, c);
	}, ctx);
	server = await server.restart(ctx);
	await (await server.client(who, ctx)).root(async (c) => {
		const ref = await c.get(Todos, {});
		assert.equal((await until(ref.list, () => true, c)).length, 20);
	}, ctx);
	assert.deepEqual(server.errors, []);
});
