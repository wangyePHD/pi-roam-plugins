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

const shot = "/Users/ts-wy/Projects/pi-roam-chat-ui/docs/screenshots/stage2-light.png";
it("file path in an answer is a blue inline link, without the filled chip box", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-path-"));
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
	const answer = `最新截图：\`${shot}\`\n\n普通链接：[Pi Roam](https://pi.dev/roam)，普通行内代码：\`inlineCode\`。`;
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: [answer] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "File path links",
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
				{ parts: ["显示截图路径"], whenBusy: "followUp", requestId: uuidv7() },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(
		`!!document.querySelector('[data-transcript-markdown] [data-mention-open="pi.files.file"]') && !!document.querySelector('[data-transcript-markdown] a')`,
	);
	await new Promise((resolve) => setTimeout(resolve, 250));
	const info = await b.evaluate<{
		tag: string;
		outer: Record<string, string>;
		chip: Record<string, string>;
		icon: string;
		label: Record<string, string>;
		visibleLabel: string;
		linkColor: string;
		code: Record<string, string>;
		text: string;
		composerChip: boolean;
	}>(`(() => {
		const outer=document.querySelector('[data-transcript-markdown] [data-mention-open="pi.files.file"]'), chip=outer.querySelector('[data-chip-kind="mention"]'), label=chip.querySelector('[data-file-chip="name"]'), icon=chip.firstElementChild, cs=e=>getComputedStyle(e), read=e=>{const c=cs(e);return{display:c.display,color:c.color,bg:c.backgroundColor,border:c.borderTopWidth,borderBottom:c.borderBottomWidth,radius:c.borderRadius,shadow:c.boxShadow,padding:c.padding,fontSize:c.fontSize,fontFamily:c.fontFamily,lineHeight:c.lineHeight,cursor:c.cursor,decoration:c.textDecorationLine,decorationColor:c.textDecorationColor}};
		return {tag:outer.tagName,outer:read(outer),chip:read(chip),icon:cs(icon).display,label:read(label),visibleLabel:label.innerText.trim(),linkColor:cs(document.querySelector('[data-transcript-markdown] a')).color,code:read(document.querySelector('[data-transcript-markdown] p code')),text:outer.innerText,composerChip:!!document.querySelector('[data-composer] [data-chip-kind]')};
	})()`);
	assert.equal(info.tag, "BUTTON");
	assert.equal(info.outer.display, "inline-block");
	assert.equal(info.outer.color, info.linkColor, "path uses the same link colour as a normal link");
	assert.equal(info.outer.bg, "rgba(0, 0, 0, 0)");
	assert.equal(info.outer.border, "0px");
	assert.equal(info.outer.shadow, "none");
	assert.equal(info.outer.cursor, "pointer");
	assert.equal(info.outer.decoration, "underline");
	assert.equal(info.chip.display, "inline");
	assert.equal(info.chip.bg, "rgba(0, 0, 0, 0)");
	assert.equal(info.chip.border, "0px");
	assert.equal(info.chip.radius, "0px");
	assert.equal(info.chip.shadow, "none");
	assert.equal(info.chip.padding, "0px");
	assert.equal(info.icon, "none");
	assert.equal(info.label.color, info.linkColor);
	assert.equal(info.label.fontSize, "15px");
	assert.ok(Math.abs(parseFloat(info.label.lineHeight) - 25.2) < 0.1, info.label.lineHeight);
	assert.equal(info.visibleLabel, shot);
	assert.ok(info.text.includes(`@${shot}`), "native accessible and copy text remains in the DOM");
	assert.equal(info.code.bg, "rgba(0, 0, 0, 0)", "ordinary inline code uses ink instead of a filled pill");
	assert.equal(info.code.border, "0px");
	assert.notEqual(info.code.color, info.linkColor, "code remains visually distinct from a file link");
	await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage5-file-links.png"));
	assert.deepEqual(server.errors, []);
});
