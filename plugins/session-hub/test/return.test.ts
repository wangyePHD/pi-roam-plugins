import assert from "node:assert/strict";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type SessionId, sessionOf, until, withTicks } from "@earendil-works/pi-roam/v1";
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
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { snapshot } from "../reply.ts";

it(
	"history navigation: persistent controls, pending work and editable state",
	{ skip: BROWSER_SKIP, timeout: 120000 },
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
		const members = [hub, a, d];
		for (let i = 3; i < 8; i++) members.push(await make(`target-${i}`, [`ok-${i}`]));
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
			for (let i = 0; i < 110; i++) {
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
		await waitUI("document.querySelectorAll('[data-hub-row]').length===8");

		const back = "[data-hub-return]",
			forward = "[data-hub-history]";
		async function header(selector: string) {
			const info = await b.evaluate<{
				count: number;
				visible: boolean;
				hit: boolean;
				y: number;
				active: boolean;
				left: number;
				right: number;
				width: number;
			}>(`(()=>{
 const es=[...document.querySelectorAll('${selector}')];const e=es[0],r=e.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;
 return {count:es.length,visible:e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&r.width>30&&r.height>=30,hit:e.contains(document.elementFromPoint(x,y)),y,active:e===document.activeElement,left:r.left,right:r.right,width:innerWidth};
 })()`);
			assert.equal(info.count, 1);
			assert.equal(info.hit, true, JSON.stringify(info));
			assert.equal(info.visible, true, JSON.stringify(info));
			assert.ok(info.y < 160 && info.left >= 0 && info.right <= info.width, JSON.stringify(info));
			return info;
		}
		async function enter() {
			await b.click(forward);
			await waitUI("!!document.querySelector('[data-hub-return]')");
			assert.equal((await header(back)).active, true);
			assert.equal(await b.evaluate("document.querySelector('[data-session-hub]')?.checkVisibility()"), false);
		}
		async function leave() {
			await b.click(back);
			await waitUI("!!document.querySelector('[data-controller-session]')");
			assert.equal((await header(forward)).active, true);
			assert.equal(await b.evaluate("document.querySelectorAll('[data-hub-return]').length"), 0);
		}
		await b.click("[data-mode=smart]");
		await b.click("[data-hub-row] button");
		await fill("保留\n完整草稿 🧪");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-review]')");
		const turns = process.env.HUB_SOAK === "1" ? 120 : 10;
		for (let n = 0; n < turns; n++) {
			await enter();
			if (n === 0) {
				await new Promise((r) => setTimeout(r, 410));
				assert.equal((await header(back)).active, true);
			}
			if (n === 0 && process.env.BACK_SHOT) await b.screenshot(process.env.BACK_SHOT);
			await leave();
			assert.equal(
				await b.evaluate("document.querySelector('[data-hub-review]')?.innerText.includes('完整草稿')"),
				true,
			);
		}
		await b.evaluate(
			"Array.from(document.querySelectorAll('[data-hub-review] button')).find(x=>x.innerText==='返回编辑').click()",
		);
		await waitUI("!!document.querySelector('[data-hub-input]')");
		assert.equal(
			await b.evaluate("document.querySelector('[data-mode=smart]').getAttribute('aria-pressed')"),
			"true",
		);
		assert.equal(await b.evaluate("document.querySelectorAll('[data-hub-row][data-picked=true]').length"), 1);
		assert.equal(await b.evaluate("document.querySelector('[data-hub-input]').value"), "保留\n完整草稿 🧪");
		await enter();
		const key = async (key: string, n: number, modifiers = 0) => {
			for (const type of ["keyDown", "keyUp"])
				await b.call("Input.dispatchKeyEvent", {
					type,
					key,
					code: key === "k" ? "KeyK" : key,
					modifiers,
					windowsVirtualKeyCode: n,
				});
		};
		const meta = await b.evaluate<boolean>("navigator.platform.startsWith('Mac')");
		await key("k", 75, meta ? 4 : 2);
		await waitUI("!!document.querySelector('[data-command-menu]')");
		await b.call("Input.insertText", { text: "返回总控" });
		await waitUI("document.querySelectorAll('[data-command-row=\"返回总控\"]').length===1");
		await key("Enter", 13);
		await waitUI(
			"!!document.querySelector('[data-controller-session]')&&!document.querySelector('[data-command-menu]')",
		);
		await enter();
		for (const [width, height, phone] of [
			[390, 844, true],
			[320, 568, true],
			[1280, 920, false],
		] as const) {
			await b.size({ width, height, phone });
			await new Promise((r) => setTimeout(r, 300));
			await header(back);
			if (phone && process.env.BACK_SHOT) await b.screenshot(`${process.env.BACK_SHOT}.mobile.png`);
		}
		await leave();
		for (const [width, height] of [
			[390, 240],
			[320, 302],
			[568, 320],
			[390, 844],
		] as const) {
			await b.size({ width, height, phone: true });
			await new Promise((r) => setTimeout(r, 200));
			await header(forward);
			await enter();
			await new Promise((r) => setTimeout(r, 200));
			const misses = await b.evaluate<number>(`(()=>{
 const button=document.querySelector("[data-hub-return]");const r=button.getBoundingClientRect();let missed=0;
 for(let x=r.left+5;x<r.right-5;x+=4)for(let y=r.top+5;y<r.bottom-5;y+=4)if(!button.contains(document.elementFromPoint(x,y)))missed++;
 return missed;})()`);
			if (process.env.BACK_SHOT && height === 240) await b.screenshot(`${process.env.BACK_SHOT}.low.png`);
			assert.equal(misses, 0, "another control overlaps the return button");
			await leave();
			for (const selector of ["[data-hub-input]", "[data-hub-send]", "[data-hub-row] button"]) {
				const hit = await b.evaluate<boolean>(`(()=>{
 const e=document.querySelector('${selector}');
 const r=e.getBoundingClientRect();
 return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
 })()`);
				if (!hit && process.env.BACK_SHOT) await b.screenshot(`${process.env.BACK_SHOT}.tiny.png`);
				assert.ok(hit, `${width}x${height}: ${selector} not reachable`);
			}
		}
		await b.size({ width: 1280, height: 920, phone: false });
		await new Promise((r) => setTimeout(r, 300));
		// The currently visible chat or controller is a property of this session in
		// this page, not of the currently mounted responsive frame.
		await enter();
		await b.click(`[data-coding-row="${a}"]`);
		await waitUI(
			`!!document.querySelector('[data-coding-session="${a}"]')&&!document.querySelector('[data-hub-return]')`,
		);
		await b.click(`[data-coding-row="${created}"]`);
		await waitUI("!!document.querySelector('[data-hub-return]')");
		await leave();
		assert.equal(
			await b.evaluate("document.querySelector('[data-mode=smart]').getAttribute('aria-pressed')"),
			"true",
		);
		assert.equal(await b.evaluate("document.querySelectorAll('[data-hub-row][data-picked=true]').length"), 1);
		await b.click("[data-mode=direct]");
		await b.evaluate(
			"Array.from(document.querySelectorAll('[data-session-hub] button')).find(x=>x.innerText==='清空').click()",
		);
		await fill("@全部 一次性测试");
		await b.click("[data-hub-send]");
		await waitUI("!!document.querySelector('[data-hub-confirm]')");
		// Navigate in the same JS turn as confirmation, before any of the 8 sends can resolve.
		await b.evaluate(
			"(()=>{document.querySelector('[data-hub-confirm]').click(); document.querySelector('[data-hub-history]').click()})()",
		);
		await waitUI("!!document.querySelector('[data-hub-return]')");
		await waitUI("document.querySelectorAll('[data-hub-card][data-state=sent]').length===8");
		await leave();
		for (const id of members) {
			const own = await inputs(id);
			assert.equal(own.length, 1);
			assert.ok(own[0].includes("一次性测试"));
		}
		assert.equal((await inputs(created)).length, 0);
		assert.deepEqual(b.errors, []);
		assert.deepEqual(server.errors, []);
	},
);
