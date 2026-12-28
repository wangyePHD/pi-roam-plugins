import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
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

it("desktop: select, open, ask, quote without sending and reload", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-side-browser-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const plugins = [TEST_MODEL_PROVIDER];
	const copies = ["side-chat", ...(process.env.SIDE_SUITE ? ["sidebar", "fork", "fast-sessions", "auto-title"] : [])];
	for (const name of copies) {
		const dest = join(dir, name);
		await cp(
			name === "side-chat" ? join(import.meta.dirname, "..") : join(import.meta.dirname, `../../pi-roam-${name}`),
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
	const label = (element: string, ...names: string[]) =>
		names.map((name) => `${element}[aria-label="${name}"]`).join(",");
	const entrySelector = label("button", "打开旁路对话", "開啟旁路對話", "Open side chat");
	const entry = el(entrySelector);
	const questionSelector = label("textarea", "在这里提问…", "在這裡提問…", "Ask a question…");
	const field = el(questionSelector);
	const quote = el(label("button", "引用到主输入框", "引用到主輸入框", "Quote in main draft"));
	const draft = el("[data-message]");
	await b.wait(`${entry}&&${el("[data-transcript-markdown] code")}`);
	const before = await main();
	await b.type("[data-message]", "/side");
	await b.wait(`Array.from(document.querySelectorAll('[role=option]')).some(n=>n.textContent.includes('side'))`);
	await b.enter();
	await b.wait(`!!${field} && !${draft}.innerText.trim()`);
	assert.deepEqual(await main(), before);
	await b.type("[data-message]", "/side 测试问题");
	await b.enter();
	await b.wait(`${field}?.value==='测试问题' && !${draft}.innerText.trim()`);
	assert.deepEqual(await main(), before);
	await b.type("[data-message]", "Draft: ");
	await b.evaluate(`document.getSelection().selectAllChildren(${el("[data-transcript-markdown] code")})`);
	await b.click(entrySelector);
	await b.wait(`${field}?.value.includes('snapshot')`);
	assert.doesNotMatch(await b.evaluate<string>(`${field}.value`), /boundaries/);
	await b.type(questionSelector, "What does it mean?");
	await b.wait(`${el(label("button", "发送到旁路对话", "傳送至旁路對話", "Send to side chat"))}?.disabled===false`);
	await b.enter();
	await b.wait(`!!${quote}`);
	await b.wait(`!!document.querySelector('[data-side-main="idle"]')`);
	await b.screenshot(join(SHOTS, "tswy-side-light.png"));
	await b.evaluate(`${quote}.click()`);
	await b.wait(`${draft}?.innerText.includes('boundaries')`);
	assert.match(await b.evaluate<string>(`${draft}.innerText`), /Draft:/);
	assert.deepEqual(await main(), before);
	await b.colorScheme("dark");
	await b.reload();
	await b.wait(`!!${quote}`);
	await b.screenshot(join(SHOTS, "tswy-side-dark.png"));
	assert.deepEqual(await main(), before);
	assert.deepEqual(server.errors, []);
});
