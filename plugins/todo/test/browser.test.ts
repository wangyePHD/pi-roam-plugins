import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { Todos } from "../plugin.ts";

it("desktop: manual add, selection, completion, project tab and reload", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-todo-browser-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const plugins = [TEST_MODEL_PROVIDER];
	const copies = ["todo", "sidebar", "side-chat", "fork", "fast-sessions", "auto-title"];
	for (const name of copies) {
		const dest = join(dir, name);
		await cp(
			name === "todo" ? join(import.meta.dirname, "..") : join(import.meta.dirname, `../../pi-roam-${name}`),
			dest,
			{
				dereference: true,
				recursive: true,
				filter: (s) => !s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith(".git"),
			},
		);
		plugins.push(dest);
	}
	const page = await openPage(
		{ plugins, viewport: DESKTOP, as: owner, allowWarnings: "test provider", colorScheme: "light" },
		ctx,
	);
	t.after(() => page.close(ctx));
	const { browser: b, server } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const { pi, home, session } = await server.host.root(async (root) => {
		const things = await root.get(Things, {});
		const pi = await things.pi({}, root);
		const home = (
			await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Playground", by, input: { folder: ids.folder(dir) } },
				root,
			)
		).workspace;
		const provider = await testModelProvider(
			server,
			{
				workspace: home,
				by: page.as,
				script: ["Use **transaction boundaries** for `snapshot`.\n\n```ts\nconst limit = 16384;\n```"],
			},
			ctx,
		);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Read-only context",
						by,
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					root,
				)
			).workspace,
		);
		return { pi, home, session };
	}, ctx);
	const client = await server.client(page.as, ctx);
	const main = () =>
		client.root(
			async (c) =>
				withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!.entries(
					{ limit: 100 },
					c,
				),
			ctx,
		);
	await client.root(
		async (c) =>
			withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
				{ parts: ["How should I handle concurrent updates?"], requestId: uuidv7(), whenBusy: "followUp" },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${home}/${session}`);
	const el = (q: string) => `document.querySelector(${JSON.stringify(q)})`;
	const exists = (q: string) => b.wait(`!!${el(q)}`);
	await exists("[data-todo-add]");
	await exists("[data-transcript-markdown] code");
	const before = await main();
	await b.click("[data-todo-add]");
	await exists("[data-todo-input]");
	await b.type("[data-todo-input]", "优化会话缓存策略");
	await b.enter();
	await exists("[data-todo-id]");
	await b.click("[data-transcript-markdown] code");
	await b.evaluate(`document.getSelection().selectAllChildren(${el("[data-transcript-markdown] code")})`);
	await exists("[data-todo-selection]");
	await b.click("[data-todo-selection]");
	await exists("[data-todo-confirm] input");
	await b.click("[data-todo-confirm] input");
	await b.enter();
	await b.wait(`document.querySelectorAll('[data-todo-id]').length===2`);
	await client.root(async (c) => {
		const ref = await c.get(Todos, {});
		const rows = await until(ref.list, (l) => l.length === 2, c);
		const selected = rows.find((r) => r.via === "selection");
		assert.ok(selected?.entry, JSON.stringify(rows));
		assert.equal(selected.excerpt, "snapshot");
		assert.equal(selected.session, session);
		assert.equal(selected.project, home);
	}, ctx);
	await b.click("[data-todo-complete]");
	await exists("[data-todo-done]");
	await b.click('[data-sidebar-tab="projects"]');
	await exists("[data-todo-id]");
	const atBottom = () =>
		b.wait(
			`Math.abs(${el("[data-todo-list]")}.getBoundingClientRect().bottom-${el("[data-coding-rail-scroll]")}.getBoundingClientRect().bottom)<12`,
		);
	await atBottom();
	await b.screenshot(join(SHOTS, "tswy-todo-light.png"));
	await b.click('[data-sidebar-tab="sessions"]');
	await b.click("[data-todo-day]");
	await b.wait(`!${el("[data-todo-id]")}`);
	await b.click("[data-todo-fold]");
	await b.wait(`!${el("[data-todo-scroll]")}`);
	await b.colorScheme("dark");
	await b.reload();
	await exists("[data-todo-add]");
	await b.wait(`${el("[data-todo-fold]")}.getAttribute('aria-expanded')==='false'`);
	await b.click("[data-todo-fold]");
	await exists("[data-todo-done]");
	await b.wait(`${el("[data-todo-day]")}.getAttribute('aria-expanded')==='false'`);
	await b.click("[data-todo-day]");
	await b.click("[data-todo-done]");
	await b.wait(`document.querySelectorAll('[data-todo-id]').length===2`);
	await atBottom();
	await b.screenshot(join(SHOTS, "tswy-todo-dark.png"));
	await b.evaluate(`${el("[data-coding-sidebar]")}.style.setProperty('--rail-width','235px')`);
	await b.wait(`${el("[data-todo-list]")}.clientWidth < 260`);
	await atBottom();
	assert.equal(await b.evaluate(`${el("[data-todo-list]")}.scrollWidth<=${el("[data-todo-list]")}.clientWidth`), true);
	await b.click("[data-todo-label]");
	await exists("[role=dialog]");
	await b.evaluate(
		`Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>['编辑','編輯','Edit'].includes(b.innerText.trim()))?.click()`,
	);
	await exists("[data-todo-editor]");
	assert.deepEqual(await main(), before);
	assert.deepEqual(server.errors, []);
});
