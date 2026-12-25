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
import { richAnswer } from "./fixture.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const shots = join(import.meta.dirname, "..", "docs", "screenshots");

type Look = {
	font: string;
	lineHeight: string;
	markdown: number;
	rowPad: string;
	bubble: number;
	columnMax: string;
	activityFont: string;
	activityHeight: number;
};
const readLook = `(() => {const q=s=>document.querySelector(s), cs=s=>getComputedStyle(q(s)); const md=q('[data-transcript-markdown]'), row=q('[data-transcript-user]').closest('[data-row-key]'), bubble=q('[data-transcript-user] > :first-child'), act=q('[data-transcript-activity]'), root=q('[data-pane-body][data-pane="transcript"]');return {font:cs('[data-transcript-markdown]').fontSize,lineHeight:cs('[data-transcript-markdown]').lineHeight,markdown:md.getBoundingClientRect().width,rowPad:getComputedStyle(row).paddingTop,bubble:bubble.getBoundingClientRect().width,columnMax:getComputedStyle(root).getPropertyValue('--tswy-chat-column-max').trim(),activityFont:act?getComputedStyle(act).fontSize:null,activityHeight:act?act.getBoundingClientRect().height:null,activityCss:act?{padding:getComputedStyle(act).padding,minHeight:getComputedStyle(act).minHeight,height:getComputedStyle(act).height,lineHeight:getComputedStyle(act).lineHeight,display:getComputedStyle(act).display}:null}})()`;

it(
	"stage 4: personal appearance previews live, persists, supports all widths and restores defaults",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-settings-"));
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
				viewport: { width: 1720, height: 1000, phone: false },
				as: owner,
				allowWarnings: "test provider",
				colorScheme: "light",
			},
			ctx,
		);
		t.after(() => page.close(ctx));
		const { browser: b, server } = page;
		const by = { kind: "person", person: page.as.person } as const;
		const absent = join(dir, "absent.txt");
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
				{ workspace: home, by: page.as, script: [callAnswer("read", { path: absent }), richAnswer] },
				ctx,
			);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Appearance settings",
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
					{
						parts: [
							"请帮我把主对话的阅读体验整理清楚，并保留讨论中的关键方案和参考信息，说明每一种宽度、字号、行高、消息间距、气泡宽度以及工具活动密度分别会影响哪些内容，方便我之后继续调整。".repeat(
								2,
							),
						],
						whenBusy: "followUp",
						requestId: uuidv7(),
					},
					c,
				),
			ctx,
		);
		await page.open(`/w/${pi}/${home}/${session}?modal=pi.chrome.me/tswy-chat-ui`);
		await b.wait(
			`!!document.querySelector('[data-chat-settings]') && !!document.querySelector('[data-transcript-markdown]') && !!document.querySelector('[data-transcript-activity]') && !document.querySelector('[data-transcript-working]')`,
		);
		await pause(500);
		const initial = await b.evaluate<Look>(readLook);
		console.log("SETTINGS_INITIAL", JSON.stringify(initial));
		assert.ok(Math.abs(initial.markdown - 840) < 1, `default measure ${initial.markdown}`);
		assert.equal(initial.font, "15px");
		assert.ok(Math.abs(parseFloat(initial.lineHeight) - 25.2) < 0.1, initial.lineHeight);
		assert.ok(Math.abs(parseFloat(initial.rowPad) - 14) < 0.1, initial.rowPad);
		assert.ok(
			initial.bubble <= 840 * 0.781 && initial.bubble > 650,
			`long bubble at its default cap: ${initial.bubble}`,
		);
		assert.equal(initial.activityFont, "11.5px");
		assert.ok(
			initial.activityHeight >= 26 && initial.activityHeight <= 28,
			`compact activity height ${initial.activityHeight}`,
		);
		// Live values are inline custom properties on the main pane root, never on :root or body.
		assert.equal(
			await b.evaluate(
				`document.querySelector('[data-pane-body][data-pane="transcript"]').style.getPropertyValue('--tswy-chat-body-size')`,
			),
			"15px",
		);
		assert.equal(await b.evaluate(`document.documentElement.style.getPropertyValue('--tswy-chat-body-size')`), "");
		assert.equal(await b.evaluate(`document.body.style.getPropertyValue('--tswy-chat-body-size')`), "");

		// Width modes: native radios in large clickable cards, each applied live.
		await b.click('[data-chat-width-option="wide"]');
		await b.wait(
			`getComputedStyle(document.querySelector('[data-pane-body][data-pane="transcript"]')).getPropertyValue('--tswy-chat-measure').trim() === '1080px'`,
		);
		await pause(100);
		let look = await b.evaluate<Look>(readLook);
		assert.ok(Math.abs(look.markdown - 1080) < 1, `wide measure ${look.markdown}`);
		await b.click('[data-chat-width-option="full"]');
		await b.wait(
			`getComputedStyle(document.querySelector('[data-pane-body][data-pane="transcript"]')).getPropertyValue('--tswy-chat-measure').includes('100cqw')`,
		);
		assert.equal(
			await b.evaluate(`getComputedStyle(document.querySelector('[data-transcript-markdown]')).fontSize`),
			"15px",
		);
		await pause(120);
		const full = await b.evaluate<Look>(readLook);
		console.log("SETTINGS_FULL", JSON.stringify(full));
		assert.ok(full.markdown > 1250 && full.markdown < 1416, `full uses pane width less gutters: ${full.markdown}`);
		assert.equal(await b.evaluate(`document.documentElement.scrollWidth-document.documentElement.clientWidth`), 0);
		await b.click('[data-chat-width-option="wide"]');
		await b.wait(
			`getComputedStyle(document.querySelector('[data-pane-body][data-pane="transcript"]')).getPropertyValue('--tswy-chat-measure').trim() === '1080px'`,
		);

		const slide = async (key: string, value: number) => {
			await b.evaluate(
				`(() => {const input=document.querySelector('[data-chat-setting="${key}"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(input,String(${value}));input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
			);
		};
		// The local draft previews immediately, before the debounced account write completes.
		await slide("fontSize", 16);
		await b.wait(`getComputedStyle(document.querySelector('[data-transcript-markdown]')).fontSize === '16px'`);
		assert.equal(
			await b.evaluate(`document.querySelector('[data-chat-save-state]').getAttribute('data-chat-save-state')`),
			"saving",
		);
		await slide("lineHeight", 1.74);
		await slide("messageGap", 34);
		await slide("bubbleWidth", 72);
		await b.click("[data-chat-compact-toggle]");
		await b.wait(`getComputedStyle(document.querySelector('[data-transcript-activity]')).fontSize === '13px'`);
		await b.wait(`document.querySelector('[data-chat-save-state]').getAttribute('data-chat-save-state') === 'saved'`);
		await pause(250);
		look = await b.evaluate<Look>(readLook);
		console.log("SETTINGS_CHANGED", JSON.stringify(look));
		assert.equal(look.font, "16px");
		assert.ok(Math.abs(parseFloat(look.lineHeight) - 27.84) < 0.1, look.lineHeight);
		assert.ok(Math.abs(parseFloat(look.rowPad) - 17) < 0.1, look.rowPad);
		assert.ok(Math.abs(look.bubble - 1080 * 0.72) < 1.5, `configured bubble width ${look.bubble}`);
		assert.equal(look.activityFont, "13px");
		assert.ok(
			look.activityHeight >= 30 && look.activityHeight <= 32,
			`comfortable activity height ${look.activityHeight}`,
		);
		assert.equal(await b.evaluate(`document.querySelector('[data-chat-setting="fontSize"]').value`), "16");
		assert.equal(
			await b.evaluate(`document.querySelector('[data-chat-compact-toggle]').getAttribute('aria-checked')`),
			"false",
		);
		await b.screenshot(join(shots, "stage4-settings-light.png"));
		await b.colorScheme("dark");
		await pause(600);
		await b.screenshot(join(shots, "stage4-settings-dark.png"));
		await b.colorScheme("light");
		await pause(350);

		// Reload: the preference is in the person's server-side account, not local storage or component state.
		await b.reload();
		await b.wait(
			`!!document.querySelector('[data-chat-settings]') && !!document.querySelector('[data-transcript-markdown]') && !!document.querySelector('[data-transcript-activity]') && !document.querySelector('[data-transcript-working]')`,
		);
		await pause(450);
		const restored = await b.evaluate<Look & { width: string; gap: string; bubbleSetting: string; compact: string }>(
			`(() => {const q=s=>document.querySelector(s),cs=s=>getComputedStyle(q(s)),md=q('[data-transcript-markdown]'),row=q('[data-transcript-user]').closest('[data-row-key]'),bubble=q('[data-transcript-user] > :first-child'),act=q('[data-transcript-activity]'),root=q('[data-pane-body][data-pane="transcript"]');return {font:cs('[data-transcript-markdown]').fontSize,lineHeight:cs('[data-transcript-markdown]').lineHeight,markdown:md.getBoundingClientRect().width,rowPad:getComputedStyle(row).paddingTop,bubble:bubble.getBoundingClientRect().width,columnMax:getComputedStyle(root).getPropertyValue('--tswy-chat-column-max').trim(),activityFont:act?getComputedStyle(act).fontSize:null,activityHeight:act?act.getBoundingClientRect().height:0,width:q('[data-chat-width-option][data-selected="true"]').getAttribute('data-chat-width-option'),gap:q('[data-chat-setting="messageGap"]').value,bubbleSetting:q('[data-chat-setting="bubbleWidth"]').value,compact:q('[data-chat-compact-toggle]').getAttribute('aria-checked')}})()`,
		);
		console.log("SETTINGS_RELOADED", JSON.stringify(restored));
		assert.equal(restored.width, "wide");
		assert.equal(restored.gap, "34");
		assert.equal(restored.bubbleSetting, "72");
		assert.equal(restored.compact, "false");
		assert.equal(restored.font, "16px");
		assert.ok(Math.abs(restored.markdown - 1080) < 1);
		assert.ok(Math.abs(parseFloat(restored.rowPad) - 17) < 0.1);
		assert.equal(restored.activityFont, "13px");

		// Restore defaults, wait for the account write, reload once more to prove the reset also persists.
		await b.click("[data-chat-reset]");
		await b.wait(`getComputedStyle(document.querySelector('[data-transcript-markdown]')).fontSize === '15px'`);
		await b.wait(`document.querySelector('[data-chat-save-state]').getAttribute('data-chat-save-state') === 'saved'`);
		await pause(250);
		const reset = await b.evaluate<Look>(readLook);
		assert.ok(Math.abs(reset.markdown - 840) < 1, `reset measure ${reset.markdown}`);
		assert.equal(reset.font, "15px");
		assert.ok(Math.abs(parseFloat(reset.lineHeight) - 25.2) < 0.1);
		assert.ok(Math.abs(parseFloat(reset.rowPad) - 14) < 0.1);
		assert.ok(reset.bubble <= 840 * 0.781 && reset.bubble > 650);
		assert.equal(reset.activityFont, "11.5px");
		await b.reload();
		await b.wait(
			`!!document.querySelector('[data-chat-settings]') && !!document.querySelector('[data-transcript-markdown]')`,
		);
		await pause(450);
		const defaults = await b.evaluate<{
			width: string;
			font: string;
			line: string;
			gap: string;
			bubble: string;
			compact: string;
		}>(
			`({width:document.querySelector('[data-chat-width-option][data-selected="true"]').getAttribute('data-chat-width-option'),font:document.querySelector('[data-chat-setting="fontSize"]').value,line:document.querySelector('[data-chat-setting="lineHeight"]').value,gap:document.querySelector('[data-chat-setting="messageGap"]').value,bubble:document.querySelector('[data-chat-setting="bubbleWidth"]').value,compact:document.querySelector('[data-chat-compact-toggle]').getAttribute('aria-checked')})`,
		);
		assert.deepEqual(defaults, {
			width: "standard",
			font: "15",
			line: "1.68",
			gap: "28",
			bubble: "78",
			compact: "true",
		});
		assert.deepEqual(server.errors, []);
	},
);
