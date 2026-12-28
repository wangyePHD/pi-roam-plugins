import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

it("paste chip: compact count, native preview and deletion", { skip: BROWSER_SKIP }, async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-paste-"));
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
			colorScheme: "dark",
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
		const provider = await testModelProvider(server, { workspace: home, by: page.as, script: ["ok"] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Paste chip",
						by,
						input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
					},
					c,
				)
			).workspace,
		);
		return { pi, home, session };
	}, ctx);
	await page.open(`/w/${pi}/${home}/${session}`);
	await b.wait(`!!document.querySelector('[data-message]') && !!document.querySelector('input[type=file]')`);
	await b.click("[data-message]");
	await b.evaluate(
		`(()=>{const el=document.querySelector('[data-message]');const dt=new DataTransfer();dt.setData("text/plain",Array.from({length:15},(_,i)=>"Code line "+i).join("\\n"));el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));})()`,
	);
	const selector = '[data-message] [data-chip-kind="paste"]';
	await b.wait(`!!document.querySelector('${selector}')`);
	await b.call("Input.insertText", { text: "先删除这些东西吧" });
	await new Promise((resolve) => setTimeout(resolve, 150));

	const box = await b.box(selector);
	assert.ok(box.width < 86 && box.height >= 18 && box.height <= 23);
	if (process.env.PASTE_SHOT) await b.screenshot(process.env.PASTE_SHOT);
	const info = await b.evaluate<{ gap: number; delta: number; chip: string; separator: string; hiddenWidth: number }>(
		`(()=>{const chip=document.querySelector('[data-chip-kind=paste]'),r=chip.getBoundingClientRect(),range=document.createRange();const el=document.querySelector('[data-message]'); range.selectNodeContents(el.lastChild);const q=range.getBoundingClientRect();return {gap:q.left-r.right,delta:q.top+q.height/2-(r.top+r.height/2),separator:getComputedStyle(chip.children[2]).display,hiddenWidth:chip.children[1].getBoundingClientRect().width,chip:chip.lastElementChild.textContent}})()`,
	);
	assert.match(info.chip, /15/);
	assert.equal(info.separator, "none");
	assert.equal(info.hiddenWidth, 1);
	assert.ok(info.gap >= 5 && Math.abs(info.delta) < 2.25);
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 7, y: box.y + 9 });
	await b.wait(`document.body.innerText.includes("Code line 0")`);
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
	await b.evaluate(
		`(()=>{const chip=document.querySelector('[data-chip-id]'),text=chip.nextSibling;document.getSelection().collapse(text,text.data.startsWith("\\u200b")?1:0);})()`,
	);
	const del = async () => {
		for (const type of ["keyDown", "keyUp"])
			await b.call("Input.dispatchKeyEvent", {
				type,
				key: "Backspace",
				code: "Backspace",
				windowsVirtualKeyCode: 8,
			});
	};
	await del();
	await new Promise((resolve) => setTimeout(resolve, 120));
	assert.equal(
		await b.evaluate(
			`getComputedStyle(document.querySelector('[data-chip-kind=paste][data-selected]')).outlineStyle`,
		),
		"solid",
	);
	await del();
	assert.equal(await b.evaluate(`!!document.querySelector('[data-chip-kind=paste]')`), false);
	assert.ok(await b.evaluate(`document.querySelector('[data-message]').textContent.includes("先删除这些东西吧")`));
	assert.deepEqual(b.errors, []);
});
