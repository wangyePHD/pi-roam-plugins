import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type SessionId, sessionOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { snapshot } from "../reply.ts";

it("project row creates a persistent main-pane controller", { skip: BROWSER_SKIP, timeout: 60000 }, async (t) => {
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
	async function make(name: string, script: string[]) {
		const provider = await testModelProvider(server, { workspace: project, by: as, name, script }, ctx);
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
	const hub = await make("指挥", ["SMART-OK"]),
		a = await make("文献", ["ALPHA"]),
		d = await make("实验", ["BETA"]);
	const client = await server.client(as, ctx);
	async function inputs(session: SessionId) {
		return client.root(async (c) => {
			const feed = await c.get(AgentConversation, { session, conversation: ROOT_MAIN });
			const v = await until(withTicks(feed, "read")!.view, (x) => snapshot(x) !== undefined, within("view", c));
			return snapshot(v)!
				.entries.filter((e) => e.kind === "pi.harness.input")
				.map((e) => JSON.stringify(e.model));
		}, ctx);
	}
	async function fill(value: string) {
		await b.evaluate(
			`(()=>{const el=document.querySelector('[data-hub-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event("input",{bubbles:true}));})()`,
		);
		await b.wait("!document.querySelector('[data-hub-send]').disabled");
	}
	async function waitUI(expression: string) {
		for (let i = 0; i < 48; i++) {
			if (await b.evaluate(expression)) return;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		if (process.env.CREATE_SHOT) await b.screenshot(process.env.CREATE_SHOT);
		throw new Error(
			`${expression} :: ${await b.evaluate("document.querySelector('[data-session-hub]')?.innerText ?? document.body.innerText.slice(-600)")} / ${b.errors.join(" ")}`,
		);
	}
	await page.open(`/w/${pi}/${project}/${hub}?app=pi.coding.app`);

	if (process.env.HUB_COMPAT) {
		await waitUI('!!document.querySelector("[data-sidebar-tab=projects]")');
		await b.click("[data-sidebar-tab=projects]");
	}
	await waitUI('!!document.querySelector("[data-new-controller]")');
	const point = await b.evaluate<{ x: number; y: number }>(
		`(()=>{const r=document.querySelector('[data-new-controller]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
	);
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(
		await b.evaluate("getComputedStyle(document.querySelector('[data-new-controller]').parentElement).opacity"),
		"1",
	);
	await b.click("[data-new-controller]");
	await waitUI('!!document.querySelector("[data-hub-create-submit]:enabled")');
	await b.evaluate(
		"document.querySelector('[data-hub-create-submit]').click();document.querySelector('[data-hub-create-submit]')?.click()",
	);
	await waitUI('!!document.querySelector("[data-controller-session] [data-hub-input]")');
	const created = await b.evaluate<SessionId>(
		"document.querySelector('[data-controller-session]').dataset.controllerSession",
	);
	assert.notEqual(created, hub);
	assert.equal((await inputs(created)).length, 0);
	await waitUI("document.querySelectorAll('[data-hub-row]').length===3");
	if (process.env.HUB_THEME) {
		const value = process.env.HUB_THEME;
		await client.root(async (c) => {
			const prefs = await c.get(MyPreferences, { key: "tswy.pi-cli-themes.theme" });
			await prefs.set({ version: 1, value }, c);
		}, ctx);
		await waitUI(`document.documentElement.dataset.piCliTheme===${JSON.stringify(value)}`);
	}
	if (process.env.CREATE_SHOT) await b.screenshot(process.env.CREATE_SHOT);
	for (const [kind, words] of [
		["direct", "不调用总控模型"],
		["self", "当前会话"],
		["smart", "汇总回复"],
	]) {
		const rect = await b.box(`[data-mode=${kind}]`);
		await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x + 10, y: rect.y + 10 });
		await waitUI(`document.querySelector('[data-hub-tip="${kind}"]')?.innerText.includes('${words}')`);
		await new Promise((r) => setTimeout(r, 200));
		assert.equal(
			await b.evaluate(`document.querySelector('[data-mode=direct]').getAttribute("aria-pressed")`),
			"true",
		);
		assert.equal(
			await b.evaluate(
				`(()=>{const el=document.querySelector('[data-hub-tip="${kind}"]');const box=el.getBoundingClientRect();return box.x>=0&&box.right<=innerWidth&&box.height>0&&box.y>0&&box.bottom<innerHeight})()`,
			),
			true,
		);
		if (kind === "smart" && process.env.CREATE_SHOT) await b.screenshot(`${process.env.CREATE_SHOT}.hover.png`);
	}
	await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 4 });
	await waitUI("!document.querySelector('[data-hub-tip]')");
	await b.evaluate("document.querySelector('[data-hub-input]').focus()");
	await b.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
	await b.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
	await waitUI("!!document.querySelector('[data-hub-tip=direct]')");
	await b.evaluate("document.activeElement.blur()");
	await b.click("[data-hub-row] button");
	await b.click("[data-hub-row]:nth-child(2) button");
	await waitUI("document.querySelectorAll('[data-hub-row][data-picked=true]').length===2");
	if (process.env.CREATE_SHOT) await b.screenshot(`${process.env.CREATE_SHOT}.selected.png`);
	await b.evaluate(
		"Array.from(document.querySelectorAll('[data-session-hub] button')).find(x=>x.innerText==='清空').click()",
	);
	await fill("@文献 READ");
	await b.click("[data-hub-send]");
	await waitUI("!!document.querySelector('[data-hub-confirm]')");
	await b.click("[data-hub-confirm]");
	await waitUI("document.querySelector('[data-hub-answer]')?.innerText==='ALPHA'");
	assert.equal((await inputs(created)).length, 0);
	assert.equal((await inputs(a)).length, 1);
	assert.equal((await inputs(d)).length, 0);
	if (process.env.CREATE_SHOT) await b.screenshot(`${process.env.CREATE_SHOT}.sent.png`);
	await b.click("[data-hub-history]");
	await waitUI("!!document.querySelector('[data-hub-return]')");
	await b.click("[data-hub-return]");
	await waitUI("!!document.querySelector('[data-controller-session]')");
	await b.click(`[data-coding-row="${d}"]`);
	await waitUI(
		`!!document.querySelector('[data-coding-session="${d}"]') && !document.querySelector('[data-controller-session]')`,
	);
	await b.click(`[data-coding-row="${created}"]`);
	await waitUI("!!document.querySelector('[data-controller-session]')");
	await b.click("[data-coding-item-of=place] [data-coding-more]");
	await waitUI("document.body.innerText.includes('新建总控会话')");
	await b.reload();
	await waitUI("!!document.querySelector('[data-controller-session] [data-hub-input]')");
	await b.size({ width: 390, height: 844, phone: true });
	await waitUI("!!document.querySelector('[data-coding-strip-body=transcript] [data-controller-session]')");
	for (const width of [390, 320]) {
		await b.size({ width, height: width === 320 ? 568 : 844, phone: true });
		await new Promise((r) => setTimeout(r, 230));
		assert.equal(
			await b.evaluate(
				`(()=>{const hub=document.querySelector('[data-session-hub]'); const r=hub.querySelector('[data-hub-send]').getBoundingClientRect();return hub.scrollWidth<=hub.clientWidth && r.bottom<=innerHeight && r.right<=innerWidth && r.width>=28})()`,
			),
			true,
		);
		if (process.env.CREATE_SHOT) await b.screenshot(`${process.env.CREATE_SHOT}.${width}.png`);
	}
	assert.deepEqual(server.errors, []);
	assert.deepEqual(b.errors, []);
});
