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

it("a sent user message can be selected and copied with one quiet copy control", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-copy-"));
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: ["收到"] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Copy user message",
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
	const userText = "这是一条需要复制的用户消息";
	await client.root(
		async (c) =>
			withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
				{ parts: [userText], whenBusy: "followUp", requestId: uuidv7() },
				c,
			),
		ctx,
	);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(
		`!!document.querySelector('[data-transcript-user]') && !!document.querySelector('[data-transcript-answer]') && !!document.querySelector('[data-tswy-user-copy]')`,
	);
	await new Promise((resolve) => setTimeout(resolve, 250));

	type Probe = { userSelect: string; buttons: number; assistantButtons: number; label: string };
	const probe = await b.evaluate<Probe>(`(() => {
		const row=document.querySelector('[data-transcript-user]'), p=row.querySelector('p');
		return {userSelect:getComputedStyle(p).userSelect,buttons:row.querySelectorAll('[data-tswy-user-copy]').length,assistantButtons:document.querySelectorAll('[data-transcript-answer] [data-tswy-user-copy]').length,label:row.querySelector('[data-tswy-user-copy]').getAttribute('aria-label')};
	})()`);
	assert.equal(probe.userSelect, "text");
	assert.equal(probe.buttons, 1);
	assert.equal(probe.assistantButtons, 0);
	assert.ok(probe.label.length > 0);

	const rect = await b.evaluate<{ x: number; y: number; width: number; height: number }>(
		`(() => { const p=document.querySelector('[data-transcript-user] p'), range=document.createRange(); range.selectNodeContents(p); const r=range.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`,
	);
	const y = rect.y + rect.height / 2;
	await b.call("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x + 2, y, button: "left", clickCount: 1 });
	for (let step = 1; step <= 8; step++) {
		await b.call("Input.dispatchMouseEvent", {
			type: "mouseMoved",
			x: rect.x + 2 + ((rect.width - 4) * step) / 8,
			y,
			button: "left",
			buttons: 1,
		});
	}
	await b.call("Input.dispatchMouseEvent", {
		type: "mouseReleased",
		x: rect.x + rect.width - 2,
		y,
		button: "left",
		clickCount: 1,
	});
	await new Promise((resolve) => setTimeout(resolve, 80));
	const selected = await b.evaluate<string>("getSelection().toString()");
	assert.equal(selected, userText, "normal mouse selection copies the message text");
	await b.evaluate("getSelection()?.removeAllRanges()");

	await b.evaluate(
		`(() => { window.__tswyCopied=null; const write=async text=>{window.__tswyCopied=text}; if(navigator.clipboard) Object.defineProperty(navigator.clipboard,'writeText',{value:write,configurable:true}); else Object.defineProperty(navigator,'clipboard',{value:{writeText:write},configurable:true}); return true; })()`,
	);
	const button = await b.box("[data-tswy-user-copy]");
	const bx = button.x + button.width / 2;
	const byY = button.y + button.height / 2;
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: bx, y: byY });
	await new Promise((resolve) => setTimeout(resolve, 120));
	const shown = await b.evaluate<{ opacity: string; pointer: string }>(
		`(() => { const c=getComputedStyle(document.querySelector('[data-tswy-user-copy]')); return {opacity:c.opacity,pointer:c.pointerEvents}; })()`,
	);
	assert.equal(shown.opacity, "1");
	assert.equal(shown.pointer, "auto");
	await b.call("Input.dispatchMouseEvent", { type: "mousePressed", x: bx, y: byY, button: "left", clickCount: 1 });
	await b.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: bx, y: byY, button: "left", clickCount: 1 });
	await b.wait(
		`window.__tswyCopied !== null && document.querySelector('[data-tswy-user-copy]').hasAttribute('data-copied')`,
	);
	const copied = await b.evaluate<{ value: string | null; label: string; check: string }>(
		`(() => { const button=document.querySelector('[data-tswy-user-copy]'); return {value:window.__tswyCopied,label:button.getAttribute('aria-label'),check:getComputedStyle(button.querySelector('.tswy-user-check-icon')).display}; })()`,
	);
	assert.equal(copied.value, userText);
	assert.equal(copied.check, "block");
	assert.notEqual(copied.label, probe.label);
	await b.screenshot(join(import.meta.dirname, "..", "docs", "screenshots", "stage5-user-copy.png"));
	assert.deepEqual(server.errors, []);
});
