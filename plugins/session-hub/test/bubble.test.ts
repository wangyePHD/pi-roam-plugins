import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, MyMarks, sessionOf, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { mentionPart } from "@earendil-works/pi-roam/v1/mentions";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionMention, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { controller } from "../mark.ts";
import { DirectoryMention } from "../roster.ts";

it(
	"automatic context stays out of bubbles; legacy directory and genuine session mention coexist",
	{ skip: BROWSER_SKIP, timeout: 60000 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "session-hub-ui-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		for (const f of await readdir("."))
			if (/\.(ts|tsx|css)$/.test(f) || f === "plugin.json") await copyFile(f, join(dir, f));
		const page = await openPage(
			{
				plugins: [dir, TEST_MODEL_PROVIDER, ...(process.env.HUB_COMPAT ?? "").split(":").filter(Boolean)],
				as: owner,
				viewport: { width: 1280, height: 920, phone: false },
				colorScheme: process.env.HUB_DARK ? "dark" : "light",
				allowWarnings: "test provider",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { server, browser: b, as } = page;
		const by = { kind: "person", person: as.person } as const;
		const { pi, project } = await server.host.root(async (c) => {
			const things = await c.get(Things, {}),
				pi = await things.pi({}, c);
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Lab", by, input: { folder: ids.folder(dir) } },
				c,
			);
			return { pi, project: workspace };
		}, ctx);

		const provider = await testModelProvider(server, { workspace: project, by: as, script: ["已收到。"] }, ctx);
		async function create(name: string) {
			return server.host.root(
				async (c) =>
					sessionOf(
						(
							await makeWorkspace(
								await c.get(Things, {}),
								SessionWorkspace,
								{
									workspace: project,
									by,
									name,
									input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
								},
								c,
							)
						).workspace,
					),
				ctx,
			);
		}
		const hub = await create("总控"),
			peer = await create("示例写作");
		const client = await server.client(as, ctx);
		const legacy = "请安排一次进度检查。\n完成后告诉我。";
		const mark = mentionPart(
			DirectoryMention,
			{
				hub,
				ticket: "old",
				at: 1,
				mode: "self",
				project: "Lab",
				shared: false,
				total: 2,
				hidden: 1,
				items: [{ title: "示例写作", status: "idle", locked: false }],
			},
			"项目会话 · 2",
		);
		await client.root(async (c) => {
			await (await c.get(MyMarks, {})).set({ workspace: hub, row: hub, mark: controller.name, value: true }, c);
			const conversation = await c.get(AgentConversation, { session: hub, conversation: ROOT_MAIN });
			const sender = withTicks(conversation, "send")!;
			await sender.submit({ parts: [legacy, "\n", mark], whenBusy: "followUp", requestId: uuidv7() }, c);
		}, ctx);
		await page.open(`/w/${pi}/${project}/${hub}?app=pi.coding.app`);
		await b.wait("!!document.querySelector('[data-mode=self]')");
		await b.click("[data-mode=self]");
		async function check(selector: string) {
			const query = `${selector} [data-transcript-user=own] p`;
			await b.wait(`!!document.querySelector('${query} [data-mention-copy]')`);

			const item = await b.evaluate<{ content: string; h: number; lh: number; hidden: boolean }>(
				`(()=>{const p=document.querySelector('${query}');return {content:p.innerText,h:p.getBoundingClientRect().height,lh:parseFloat(getComputedStyle(p).lineHeight),hidden:!p.querySelector('[data-mention-copy]').getClientRects().length}})()`,
			);
			assert.equal(item.content, legacy);
			assert.equal(item.hidden, true);
			assert.ok(item.h <= item.lh * 2 + 1, JSON.stringify(item));
		}
		await check("[data-hub-conversation]");
		if (process.env.CLEAN_SHOT) {
			await new Promise((r) => setTimeout(r, 550));
			await b.screenshot(process.env.CLEAN_SHOT);
		}
		await b.click("[data-hub-history]");
		await check("[data-pane-element] > :not(:has([data-session-hub]))");
		await b.click("[data-hub-return]");
		await client.root(async (c) => {
			const feed = await c.get(AgentConversation, { session: hub, conversation: ROOT_MAIN });
			await withTicks(feed, "send")!.submit(
				{
					parts: ["这里的会话：", mentionPart(SessionMention, { session: peer }, "示例写作")],
					whenBusy: "followUp",
					requestId: uuidv7(),
				},
				c,
			);
		}, ctx);
		await b.wait("!!document.querySelector('[data-hub-conversation] [data-mention-open]')");
		assert.equal(
			await b.evaluate("document.querySelector('[data-hub-conversation] [data-mention-open]').checkVisibility()"),
			true,
		);
		await b.size({ width: 390, height: 844, phone: true });
		await b.wait(
			"!!document.querySelector('[data-coding-strip-body=transcript] [data-hub-conversation] [data-mention-open]')",
		);
		assert.equal(
			await b.evaluate(
				"document.querySelector('[data-hub-conversation] [data-transcript-user=own] p').innerText.trim()",
			),
			legacy,
		);
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
	},
);
