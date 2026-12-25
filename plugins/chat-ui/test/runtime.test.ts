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
	callAnswer,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

it(
	"stage 2: failed tool stays visible and native steps open beside the conversation",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-tools-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const root = join(dir, "chat-ui");
		await cp(join(import.meta.dirname, ".."), root, {
			recursive: true,
			filter: (s) =>
				!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
		});
		const page = await openPage(
			{
				plugins: [TEST_MODEL_PROVIDER, root],
				viewport: { width: 1280, height: 900, phone: false },
				as: owner,
				allowWarnings: "test provider",
				colorScheme: "light",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { browser: b, server } = page;
		const by = { kind: "person", person: page.as.person } as const;
		const missing = join(dir, "this-file-does-not-exist.txt");
		const { pi, home, session } = await server.host.root(async (c) => {
			const things = await c.get(Things, {});
			const pi = await things.pi({}, c);
			const home = (
				await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name: "Playground", by, input: { folder: ids.folder(dir) } },
					c,
				)
			).workspace;
			const provider = await testModelProvider(
				server,
				{
					workspace: home,
					by: page.as,
					script: [
						callAnswer("read", { path: missing }),
						"文件未能读取。上面的错误保留了原生详情，可以展开查看。",
					],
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
							name: "Tool error",
							by,
							input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
						},
						c,
					)
				).workspace,
			);
			return { pi, home, session };
		}, ctx);
		const client = await server.client(page.as, ctx);
		await client.root(
			async (c) =>
				withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
					{ parts: ["Read the file for me."], whenBusy: "followUp", requestId: uuidv7() },
					c,
				),
			ctx,
		);
		await page.open(`/w/${pi}/${home}/${session}`);
		await b.wait(
			`document.querySelector('[data-transcript-answer="final"]') && !document.querySelector('[data-transcript-working]')`,
		);
		await new Promise((resolve) => setTimeout(resolve, 300));
		const info = await b.evaluate<{
			activity: number;
			text: string;
			negative: { text: string; visible: boolean; color: string }[];
			rowCount: number;
		}>(`(() => {
		const activity=document.querySelectorAll('[data-transcript-activity]');
		const negative=Array.from(document.querySelectorAll('[data-transcript] [data-semantic="negative"]'),e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return{text:e.textContent,visible:r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none',color:c.color}});
		return {activity:activity.length,text:activity[0]?.textContent??'',negative,rowCount:document.querySelectorAll('[data-transcript] [data-row-key]').length};
	})()`);
		console.log("TOOL_INFO", JSON.stringify(info));
		assert.ok(info.activity >= 1, "native activity row is retained");
		assert.match(info.text, /读取|文件/);
		assert.ok(info.negative.length > 0, "native failure count exists");
		assert.ok(
			info.negative.every((n) => n.visible && n.text),
			"failure remains visible",
		);
		await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage2-tool-error.png"));
		// Press the native activity line: the official steps view opens in a side pane.
		await b.click("[data-transcript-activity]");
		await b.wait(
			`document.querySelectorAll('[data-pane-body]').length > 1 || !!document.querySelector('[data-transcript-step-row]')`,
		);
		await new Promise((resolve) => setTimeout(resolve, 300));
		const steps = await b.evaluate<{ panes: number; detail: string }>(
			`({panes:document.querySelectorAll('[data-pane-body]').length,detail:document.body.innerText.includes(${JSON.stringify(missing)}) ? 'path' : ''})`,
		);
		console.log("STEPS_INFO", JSON.stringify(steps));
		assert.ok(steps.panes > 1 || steps.detail === "path", "steps opened");
		assert.deepEqual(server.errors, []);
	},
);
