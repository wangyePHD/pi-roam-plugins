import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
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
import { longCode, richAnswer } from "./fixture.ts";

type Box = { x: number; y: number; w: number; h: number; bottom: number; right: number };
type Scroll = { cw: number; sw: number };
type Style = {
	fontSize: string;
	lineHeight: string;
	borderRadius: string;
	padding: string;
	overflowX: string;
	color: string;
};
type Metrics = {
	toEnd: Box;
	content: Box;
	markdown: Box;
	mdStyle: Style;
	bubble: Box;
	bubbleStyle: Style;
	userRow: Box;
	code: Box;
	codeStyle: Style;
	preStyle: Style;
	preScroll: Scroll;
	tableScroll: Scroll & { overflow: string };
	thStyle: Style;
	tdStyle: Style;
	quoteStyle: Style;
	quoteBefore: string;
	inlineStyle: Style;
	scroller: Box & Scroll & { sh: number; ch: number };
	foot: Box;
	dock: Box;
	bodyOverflow: number;
	footOpacity: string;
};
type Narrow = { cw: number; mw: number; pad: string; sw: number; sr: number; body: number; bubble: number };

const shots = join(import.meta.dirname, "..", "docs", "screenshots");
const el = (q: string) => `document.querySelector(${JSON.stringify(q)})`;

it(
	"stage 2: rich answer, adaptive width, bubbles, scroll clearance, light/dark/narrow",
	{ skip: BROWSER_SKIP },
	async (t) => {
		await mkdir(shots, { recursive: true });
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-browser-"));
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
		const { pi, home, session } = await server.host.root(async (rootCtx) => {
			const things = await rootCtx.get(Things, {});
			const pi = await things.pi({}, rootCtx);
			const home = (
				await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name: "Pi-Roam 改造", by, input: { folder: ids.folder(dir) } },
					rootCtx,
				)
			).workspace;
			const provider = await testModelProvider(
				server,
				{ workspace: home, by: page.as, script: [richAnswer, "好的，已记住。", longCode] },
				ctx,
			);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "对话界面优化",
							by,
							input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
						},
						rootCtx,
					)
				).workspace,
			);
			return { pi, home, session };
		}, ctx);
		const client = await server.client(page.as, ctx);
		const submit = (text: string) =>
			client.root(
				async (c) =>
					withTicks(await c.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!.submit(
						{ parts: [text], whenBusy: "followUp", requestId: uuidv7() },
						c,
					),
				ctx,
			);
		await submit("帮我梳理一下主对话的视觉层次。希望阅读更舒服、工具调用不抢注意力，输入框也像一个整体。");
		await page.open(`/w/${pi}/${home}/${session}`);
		const ready = `document.querySelectorAll('[data-transcript-answer="final"]').length >= 1 && !document.querySelector('[data-transcript-working]')`;
		await b.wait(ready);
		await b.evaluate(`${el("[data-transcript-scroller]")}.scrollTop=0`);
		await new Promise((resolve) => setTimeout(resolve, 500));
		await b.evaluate(`${el("[data-transcript-scroller]")}.scrollTop=0`);
		await new Promise((resolve) => setTimeout(resolve, 100));
		console.log("SCROLL_TOP_LIGHT", await b.evaluate<number>(`${el("[data-transcript-scroller]")}.scrollTop`));
		await b.screenshot(join(shots, "stage2-light.png"));
		const metrics = await b.evaluate<Metrics & { tableAfterScroll: number }>(`(() => {
		const q = s => document.querySelector(s);
		const rect = s => { const e=q(s); if(!e)return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,bottom:r.bottom,right:r.right}; };
		const style = s => { const e=q(s); if(!e)return null; const c=getComputedStyle(e); return {fontSize:c.fontSize,lineHeight:c.lineHeight,color:c.color,bg:c.backgroundColor,borderRadius:c.borderRadius,border:c.borderTopWidth,padding:c.padding,overflowX:c.overflowX,columnGap:c.columnGap}; };
		const code=q('[data-transcript-markdown] [data-code-snippet]'); const codeScroll=code?.firstElementChild;
		const scroller=q('[data-transcript-scroller]');
		const pre=code?.querySelector('pre');
		const table=q('[data-transcript-markdown] table');
		const tableScroll=table?.parentElement;
		const toEnd=rect('[data-transcript-to-end]');
		scroller.scrollTop=scroller.scrollHeight;
		const foot=q('[data-transcript-answer-foot]');
		return {
			toEnd,
			pane:rect('[data-pane-body][data-pane="transcript"]'), content:rect('[data-transcript-scroller] > [data-selectable]'), colStyle:style('[data-transcript-scroller] > [data-selectable]'),
			markdown:rect('[data-transcript-markdown]'), mdStyle:style('[data-transcript-markdown]'),
			bubble:rect('[data-transcript-user] > :first-child'), bubbleStyle:style('[data-transcript-user] > :first-child'), userRow:rect('[data-transcript-user]'),
			code:rect('[data-code-snippet]'), codeStyle:style('[data-code-snippet]'), preStyle:style('[data-code-snippet] pre'), preScroll:codeScroll?{cw:codeScroll.clientWidth,sw:codeScroll.scrollWidth}:null,
			tableScroll:tableScroll?{cw:tableScroll.clientWidth,sw:tableScroll.scrollWidth,overflow:getComputedStyle(tableScroll).overflowX}:null,tableAfterScroll:(()=>{if(!tableScroll)return 0;tableScroll.scrollLeft=tableScroll.scrollWidth;return tableScroll.scrollLeft})(), table:rect('table'), thStyle:style('[data-transcript-markdown] th'), tdStyle:style('[data-transcript-markdown] td'),
			quoteStyle:style('[data-transcript-markdown] blockquote'), quoteBefore:getComputedStyle(q('[data-transcript-markdown] blockquote'),'::before').content, inlineStyle:style('[data-transcript-markdown] p code'),
			scroller:{...rect('[data-transcript-scroller]'), sh:scroller.scrollHeight, ch:scroller.clientHeight, sw:scroller.scrollWidth, cw:scroller.clientWidth},
			foot:rect('[data-transcript-answer-foot]'), dock:rect('[data-main-foot]'), bodyOverflow:document.documentElement.scrollWidth-document.documentElement.clientWidth, footOpacity:getComputedStyle(foot).opacity,
			composerStyle:style('[data-composer]'),
		};
	})()`);
		const m = metrics;
		await new Promise((resolve) => setTimeout(resolve, 200));
		await b.screenshot(join(shots, "stage2-markdown.png"));
		assert.ok(Math.abs(m.content.w - 904) < 1.5, `column outer ${m.content.w}`);
		assert.ok(Math.abs(m.markdown.w - 840) < 1, `content measure ${m.markdown.w}`);
		assert.equal(m.mdStyle.fontSize, "15px");
		assert.ok(Math.abs(parseFloat(m.mdStyle.lineHeight) - 25.2) < 0.1, m.mdStyle.lineHeight);
		assert.equal(m.bubbleStyle.borderRadius, "20px 20px 6px");
		assert.ok(
			m.toEnd.x >= m.markdown.right + 8,
			`to-end in gutter ${JSON.stringify({ toEnd: m.toEnd, markdown: m.markdown })}`,
		);
		assert.ok(m.toEnd.right <= m.scroller.right, "to-end inside pane");
		assert.ok(m.bubble.w <= m.markdown.w * 0.781, `bubble ${m.bubble.w}`);
		assert.equal(m.preStyle.fontSize, "13px");
		assert.equal(m.codeStyle.borderRadius, "14px");
		assert.ok(m.preScroll.sw > m.preScroll.cw, `pre overflow ${JSON.stringify(m.preScroll)}`);
		assert.ok(m.tableScroll.sw > m.tableScroll.cw, `table scroll ${JSON.stringify(m.tableScroll)}`);
		assert.ok(m.tableAfterScroll > 100, `table horizontal scroll ${m.tableAfterScroll}`);
		assert.equal(m.inlineStyle.fontSize, "13px");
		assert.equal(m.quoteBefore, "none");
		assert.equal(m.quoteStyle.fontSize, "15px");
		assert.equal(m.bodyOverflow, 0);
		assert.ok(
			m.foot.bottom <= m.scroller.bottom - 24,
			`last answer foot clear ${JSON.stringify({ foot: m.foot, scroller: m.scroller })}`,
		);
		assert.ok(m.foot.bottom <= m.dock.y, "foot above dock");
		assert.deepEqual(server.errors, []);
		// Dark at the same width and state.
		await b.colorScheme("dark");
		await b.wait(`getComputedStyle(${el("[data-transcript-markdown]")}).color !== '${m.mdStyle.color}'`);
		await new Promise((resolve) => setTimeout(resolve, 600));
		await b.evaluate(`${el("[data-transcript-scroller]")}.scrollTop=0`);
		await new Promise((resolve) => setTimeout(resolve, 150));
		await b.screenshot(join(shots, "stage2-dark.png"));
		// Narrow desktop: sidebar still present or compact, measure adapts to available pane width.
		await b.size({ width: 760, height: 900, phone: false });
		await b.wait(`${el("[data-transcript-scroller]")}.clientWidth < 800`);
		await b.wait(ready);
		await b.colorScheme("light");
		await new Promise((resolve) => setTimeout(resolve, 600));
		await b.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: 120, y: 320, deltaX: 0, deltaY: -140 });
		await new Promise((resolve) => setTimeout(resolve, 250));
		await b.evaluate(`${el("[data-transcript-scroller]")}.scrollTop=0`);
		await new Promise((resolve) => setTimeout(resolve, 200));
		console.log("SCROLL_TOP_NARROW", await b.evaluate<number>(`${el("[data-transcript-scroller]")}.scrollTop`));
		await b.screenshot(join(shots, "stage2-narrow.png"));
		const narrow = await b.evaluate<Narrow>(
			`(() => {const c=document.querySelector('[data-transcript-scroller] > [data-selectable]');const m=document.querySelector('[data-transcript-markdown]');const s=document.querySelector('[data-transcript-scroller]');const cr=c.getBoundingClientRect(),mr=m.getBoundingClientRect();return{cw:cr.width,mw:mr.width,pad:getComputedStyle(c).paddingLeft,sw:s.scrollWidth,sr:s.clientWidth,body:document.documentElement.scrollWidth-document.documentElement.clientWidth,bubble:document.querySelector('[data-transcript-user] > :first-child').getBoundingClientRect().width}})()`,
		);
		console.log("STAGE2_NARROW", JSON.stringify(narrow));
		const n = narrow;
		assert.ok(n.mw < 760 && n.mw >= 480, `narrow measure ${n.mw}`);
		assert.ok(n.bubble <= n.mw * 0.781);
		assert.equal(n.body, 0);
		assert.equal(n.sw, n.sr);
		// A short message hugs its words; a second turn uses the native composer and backend unchanged.
		await b.click("[data-message]");
		await b.type("[data-message]", "好的");
		await b.wait(`!${el("[data-composer-send]")}?.disabled`);
		await b.enter();
		await b.wait(
			`document.querySelectorAll('[data-transcript-answer="final"]').length === 2 && !document.querySelector('[data-transcript-working]')`,
		);
		await new Promise((resolve) => setTimeout(resolve, 250));
		const widths = await b.evaluate<number[]>(
			`Array.from(document.querySelectorAll('[data-transcript-user="own"] > :first-child'), e => e.getBoundingClientRect().width)`,
		);
		console.log("BUBBLE_WIDTHS", JSON.stringify(widths));
		assert.equal(widths.length, 2);
		assert.ok(widths[0]! <= n.mw * 0.781 && widths[0]! > 400, "long bubble reaches its cap");
		assert.ok(widths[1]! < 160, `short bubble hugs its words: ${widths[1]}`);
		// A tall fenced block grows in full and its final lines can still scroll clear of the composer.
		await b.click("[data-message]");
		await b.type("[data-message]", "再看一段长代码");
		await b.wait(`!${el("[data-composer-send]")}?.disabled`);
		await b.enter();
		await b.wait(
			`document.querySelectorAll('[data-transcript-answer="final"]').length === 3 && !document.querySelector('[data-transcript-working]')`,
		);
		await b.wait(`document.querySelectorAll('[data-transcript-answer-foot]').length === 3`);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await b.evaluate(
			`${el("[data-transcript-scroller]")}.scrollTop = ${el("[data-transcript-scroller]")}.scrollHeight`,
		);
		await new Promise((resolve) => setTimeout(resolve, 150));
		const tall = await b.evaluate<{
			h: number;
			bottom: number;
			scrollerBottom: number;
			sh: number;
			ch: number;
			footBottom: number;
			lines: number;
		}>(
			`(() => {const s=${el("[data-transcript-scroller]")};const code=Array.from(document.querySelectorAll("[data-code-snippet]")).at(-1),r=code.getBoundingClientRect(),sr=s.getBoundingClientRect(),foot=Array.from(document.querySelectorAll("[data-transcript-answer-foot]")).at(-1).getBoundingClientRect(),pre=code.querySelector("pre");return{h:r.height,bottom:r.bottom,scrollerBottom:sr.bottom,sh:code.scrollHeight,ch:code.clientHeight,footBottom:foot.bottom,lines:pre.textContent.split(String.fromCharCode(10)).length}})()`,
		);
		console.log("TALL_CODE", JSON.stringify(tall));
		assert.ok(tall.h > 500, `tall code block keeps its full height: ${tall.h}`);
		assert.equal(tall.lines, 24);
		assert.ok(tall.sh <= tall.ch + 1, "no vertical clipping inside the code block");
		assert.ok(tall.footBottom <= tall.scrollerBottom - 24, "last operation row clears the scroller edge");
		assert.ok(tall.footBottom < (await b.box("[data-main-foot]")).y, "last operation row sits above the composer");
		assert.deepEqual(server.errors, []);
	},
);
