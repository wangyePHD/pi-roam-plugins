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
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { richAnswer } from "./fixture.ts";

const extra = (process.env.CHATUI_COMPAT_PLUGINS ?? "").split(":").filter(Boolean);
it(
	"scoped appearance coexists with the installed local plugins",
	{ skip: BROWSER_SKIP || extra.length === 0 },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-compat-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const root = join(dir, "chat-ui");
		await cp(join(import.meta.dirname, ".."), root, {
			recursive: true,
			filter: (s) =>
				!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
		});
		const page = await openPage(
			{
				plugins: [TEST_MODEL_PROVIDER, root, ...extra],
				viewport: { width: 1440, height: 1000, phone: false },
				as: owner,
				allowWarnings: "test provider",
				colorScheme: "light",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { browser: b, server } = page;
		const by = { kind: "person", person: page.as.person } as const;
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
			const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [richAnswer] }, ctx);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Compatibility",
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
		await client.root(async (c) => {
			const feed = await c.get(AgentConversation, { session, conversation: ROOT_MAIN });
			await withTicks(feed, "send")!.submit(
				{ parts: ["Check the theme."], whenBusy: "followUp", requestId: uuidv7() },
				c,
			);
		}, ctx);
		await page.open(`/w/${pi}/${home}/${session}`);
		await b.wait(`!!document.querySelector('[data-transcript-answer="final"]')`);
		await new Promise((resolve) => setTimeout(resolve, 500));
		const read = () =>
			b.evaluate<{
				md: string;
				bubble: string;
				bubbleBg: string;
				codeBg: string;
				canvas: string;
				radius: string;
				background: string;
			}>(
				`(() => {const c=s=>getComputedStyle(document.querySelector(s));
				const probe=document.createElement('span');
				probe.style.backgroundColor='var(--semantic-color-background-canvas)';
				document.querySelector('[data-code-snippet]').append(probe);
				const canvas=getComputedStyle(probe).backgroundColor;
				probe.remove();
				return {md:c('[data-transcript-markdown]').color,bubble:c('[data-transcript-user] > :first-child').color,bubbleBg:c('[data-transcript-user] > :first-child').backgroundColor,codeBg:c('[data-code-snippet]').backgroundColor,canvas,radius:c('[data-transcript-user] > :first-child').borderRadius,background:getComputedStyle(document.querySelector('[data-pane-body][data-pane="transcript"]')).backgroundColor}})()`,
			);
		const light = await read();
		await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage2-installed-theme-light.png"));
		await b.colorScheme("dark");
		await b.wait(
			`getComputedStyle(document.querySelector('[data-transcript-markdown]')).color !== ${JSON.stringify(light.md)}`,
		);
		await new Promise((resolve) => setTimeout(resolve, 500));
		const dark = await read();
		await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage2-installed-theme-dark.png"));
		console.log("COMPAT_THEME", JSON.stringify({ light, dark }));
		assert.notEqual(light.md, dark.md);
		assert.notEqual(light.bubbleBg, dark.bubbleBg);
		// A translucent code tint is composited over a theme-dependent canvas.
		assert.notEqual(light.codeBg, "rgba(0, 0, 0, 0)");
		assert.notEqual(dark.codeBg, "rgba(0, 0, 0, 0)");
		assert.notEqual(light.canvas, dark.canvas);
		assert.equal(light.radius, "17px");
		assert.equal(dark.radius, "17px");
		assert.deepEqual(server.errors, []);
	},
);
