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

type Box = { x: number; y: number; width: number; height: number };
type Paint = {
	w: number;
	h: number;
	radius: string;
	bg: string;
	color: string;
	borderColor: string;
	borderBottom: string;
	borderTop: string;
	fontSize: string;
	lineHeight: string;
	opacity: string;
	disabled?: boolean;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const shots = join(import.meta.dirname, "..", "docs", "screenshots");

it(
	"stage 3: action hover/focus, detached native composer, send/focus state and quote without changing the sidebar",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-stage3-"));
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
							name: "Actions and composer",
							by,
							input: { model: { provider, model: ids.model("faux-thinking"), thinking: "medium" } },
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
					{ parts: ["整理主对话的输入和操作体验。"], whenBusy: "followUp", requestId: uuidv7() },
					c,
				),
			ctx,
		);
		await page.open(`/w/${pi}/${home}/${session}`);
		await b.wait(
			`!!document.querySelector('[data-transcript-answer-foot]') && !document.querySelector('[data-transcript-working]')`,
		);
		const move = (x: number, y: number) => b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
		await b.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()");
		await move(6, 6);
		await pause(250);
		const initial = await b.evaluate<{
			field: Paint;
			footer: Paint;
			foot: Paint;
			buttons: Paint[];
			iconButtons: (Paint & { label: string })[];
			prompt: Paint;
			send: Paint;
			attach: Paint;
			pill: Box;
			fieldBox: Box;
			footerBox: Box;
			composer: Paint;
		}>(`(() => {
		const q=s=>document.querySelector(s), p=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return{w:r.width,h:r.height,radius:c.borderRadius,bg:c.backgroundColor,color:c.color,borderColor:c.borderColor,borderBottom:c.borderBottomWidth,borderTop:c.borderTopWidth,fontSize:c.fontSize,lineHeight:c.lineHeight,opacity:c.opacity}}, box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}};
		const field=q('[data-composer-field]'),footer=q('[data-composer-footer]'),send=q('[data-composer-send]'),attach=q('[data-composer-attach]');
		return{field:p(field),footer:p(footer),foot:p(q('[data-transcript-answer-foot]')),buttons:Array.from(document.querySelectorAll('[data-transcript-answer-foot] button'),p),iconButtons:Array.from(document.querySelectorAll('[data-composer-footer] button:not([data-icon-button])'),e=>({...p(e),label:e.getAttribute('aria-label')??e.textContent??''})),prompt:p(q('[data-composer-field] [data-message]')),send:{...p(send),disabled:send.disabled},attach:p(attach),pill:box(q('[data-composer-footer]')),fieldBox:box(field),footerBox:box(footer),composer:p(q('[data-composer]'))};
	})()`);
		console.log("STAGE3_INITIAL", JSON.stringify(initial));
		assert.equal(initial.foot.opacity, "0", "answer actions rest invisible on hover-capable desktop");
		assert.equal(initial.buttons.length >= 2, true, "native Copy and Quote remain");
		for (const button of initial.buttons)
			assert.ok(Math.abs(button.w - 28) < 0.6 && Math.abs(button.h - 28) < 0.6, "action hit target is 28px");
		// Native field + footer are separated by a small gap.
		assert.ok(
			Math.abs(initial.footerBox.y - (initial.fieldBox.y + initial.fieldBox.height) - 4) <= 0.8,
			`field/footer seam ${JSON.stringify({ fieldBox: initial.fieldBox, footerBox: initial.footerBox })}`,
		);
		assert.ok(
			Math.abs(initial.footerBox.x - initial.fieldBox.x) < 0.6 &&
				Math.abs(initial.footerBox.width - initial.fieldBox.width) < 0.6,
			"one shell width",
		);
		assert.equal(initial.field.radius, "19px");
		assert.equal(initial.footer.radius, "0px");
		assert.equal(initial.field.borderBottom, "1px");
		assert.equal(initial.footer.borderTop, "0px");
		assert.notEqual(initial.field.bg, "rgba(0, 0, 0, 0)");
		assert.equal(initial.footer.bg, "rgba(0, 0, 0, 0)");
		assert.equal(initial.prompt.fontSize, "15px");
		assert.ok(Math.abs(parseFloat(initial.prompt.lineHeight) - 23.7) < 0.1, initial.prompt.lineHeight);
		assert.ok(
			initial.iconButtons.some((i) => i.label.includes("模型") || /model/i.test(i.label)),
			"native model picker remains in the footer",
		);
		assert.ok(initial.iconButtons.length >= 2, "native model and reasoning pickers remain");
		assert.ok(
			initial.iconButtons.every((i) => i.h >= 26 && i.h <= 32),
			"footer pickers remain compact",
		);
		assert.deepEqual(initial.send.w, 30);
		assert.equal(initial.send.disabled, true);
		assert.equal(initial.attach.w, 30);
		await checkSlider(b);
		// Keyboard focus on an existing action reveals the row too, without a pointer hover.
		await b.evaluate("document.querySelector('[data-transcript-answer-foot] button').focus()");
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-transcript-answer-foot]')).opacity) > 0.95`,
		);
		assert.equal(await b.evaluate("document.activeElement?.getAttribute('aria-label')"), "复制回答");
		await b.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()");
		await pause(250);
		assert.equal(
			await b.evaluate<string>(`getComputedStyle(document.querySelector('[data-transcript-answer-foot]')).opacity`),
			"0",
		);
		// Typing focuses the whole shell, enables the native Send, and leaves the draft editable.
		await b.click("[data-message]");
		await b.type("[data-message]", "把输入框和操作栏也一起整理一下。");
		await b.wait(`!document.querySelector('[data-composer-send]').disabled`);
		await pause(250);
		const active = await b.evaluate<{
			fieldBorder: string;
			footerBorder: string;
			send: Paint;
			sendDisabled: boolean;
			fieldY: number;
			footerBottom: number;
		}>(
			`(() => {const f=getComputedStyle(document.querySelector('[data-composer-field]')),o=getComputedStyle(document.querySelector('[data-composer-footer]')),s=document.querySelector('[data-composer-send]'),c=getComputedStyle(s),r=document.querySelector('[data-composer-footer]').getBoundingClientRect();return{fieldBorder:f.borderTopColor,footerBorder:o.borderBottomColor,send:{w:s.getBoundingClientRect().width,h:s.getBoundingClientRect().height,radius:c.borderRadius,bg:c.backgroundColor,color:c.color,borderColor:c.borderColor,borderBottom:'',borderTop:'',fontSize:'',lineHeight:'',opacity:c.opacity},sendDisabled:s.disabled,sendAttrs:[...s.attributes].map(a=>a.name+'='+a.value).join(' '),fieldY:document.querySelector('[data-composer-field]').getBoundingClientRect().y,footerBottom:r.bottom}})()`,
		);
		console.log("STAGE3_ACTIVE", JSON.stringify(active));
		assert.equal(active.sendDisabled, false);
		assert.notEqual(active.fieldBorder, active.footerBorder, "focus belongs to the field only");
		assert.notEqual(active.fieldBorder, initial.field.borderColor.split(" ")[0], "focus visibly changes the border");
		assert.equal(active.send.radius, "50%");
		assert.equal(
			await b.evaluate(`getComputedStyle(document.querySelector('[data-composer-send]'),'::before').content`),
			"none",
			"no second button surface",
		);
		for (const kind of ["context", "cache", "cost"]) {
			await b.click(`[data-figure="${kind}"]`);
			const popup = `document.querySelector('[data-figure-detail="${kind}"]')`;
			await b.wait(`!!${popup}?.querySelector('[data-figure-headline]')`);
			assert.ok(
				await b.evaluate(
					`(() => {const d=${popup};return d.scrollWidth<=d.clientWidth+1 && d.querySelectorAll('dl dd').length>=2 && parseFloat(getComputedStyle(d.querySelector('header > :first-child')).fontSize)<=14})()`,
				),
				`${kind} popover preserves the labels and values without clipping`,
			);
			await b.click("[data-message]");
			await b.wait(`!${popup}`);
		}
		assert.notEqual(active.send.bg, initial.send.bg, "enabled send has its distinct filled look");
		assert.notEqual(active.send.bg, "rgba(0, 0, 0, 0)");
		// Hover the answer's action row: the row appears without moving layout; the native Quote still works.
		const footBefore = await b.box("[data-transcript-answer-foot]");
		await move(footBefore.x + footBefore.width / 2, footBefore.y + footBefore.height / 2);
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-transcript-answer-foot]')).opacity) > 0.95`,
		);
		const footAfter = await b.box("[data-transcript-answer-foot]");
		assert.ok(
			Math.abs(footAfter.y - footBefore.y) < 0.6 && Math.abs(footAfter.height - footBefore.height) < 0.6,
			"show/hide never shifts layout",
		);
		await b.screenshot(join(shots, "stage3-light.png"));
		await b.colorScheme("dark");
		await pause(650);
		await move(footAfter.x + footAfter.width / 2, footAfter.y + footAfter.height / 2);
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-transcript-answer-foot]')).opacity) > 0.95`,
		);
		await b.screenshot(join(shots, "stage3-dark.png"));
		await b.size({ width: 760, height: 900, phone: false });
		await b.wait(`document.querySelector('[data-transcript-scroller]').clientWidth < 800`);
		await pause(400);
		await b.colorScheme("light");
		await pause(500);
		await b.evaluate("document.querySelector('[data-message]').focus()");
		const nf = await b.box("[data-transcript-answer-foot]");
		await move(nf.x + nf.width / 2, nf.y + nf.height / 2);
		await b.wait(
			`parseFloat(getComputedStyle(document.querySelector('[data-transcript-answer-foot]')).opacity) > 0.95`,
		);
		const narrow = await b.evaluate<{
			overflow: number;
			fw: number;
			footerBottom: number;
			dockBottom: number;
			fh: number;
		}>(
			`(()=>{const f=document.querySelector('[data-composer-field]').getBoundingClientRect(),o=document.querySelector('[data-composer-footer]').getBoundingClientRect(),d=document.querySelector('[data-main-foot]').getBoundingClientRect();return{overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,fw:f.width,footerBottom:o.bottom,dockBottom:d.bottom,fh:f.height}})()`,
		);
		console.log("STAGE3_NARROW", JSON.stringify(narrow));
		assert.equal(narrow.overflow, 0);
		assert.ok(narrow.fw < 760 && narrow.fw > 680, `composer fits narrow pane: ${narrow.fw}`);
		assert.ok(narrow.footerBottom < narrow.dockBottom, "composer stays inside dock");
		await b.screenshot(join(shots, "stage3-narrow.png"));
		// Existing native Quote handler is untouched: it appends to the draft, never sends it.
		const beforeQuote = await b.evaluate<string>(`document.querySelector('[data-message]').innerText`);
		await b.click("[data-transcript-quote]");
		await pause(250);
		const afterQuote = await b.evaluate<string>(`document.querySelector('[data-message]').innerText`);
		assert.notEqual(afterQuote, beforeQuote, "Quote inserts into the main composer");
		assert.ok(afterQuote.includes("把输入框和操作栏也一起整理一下"), "existing draft is preserved beside the quote");
		// Touch device: native actions remain visible without hover and controls have finger-sized targets.
		await b.size({ width: 390, height: 844, phone: true });
		await pause(500);
		await move(3, 80);
		await pause(300);
		const touch = await b.evaluate<{
			coarse: boolean;
			footOpacity: string;
			attach: number;
			send: number;
			sendRadius: string;
		}>(
			`(()=>{const c=s=>getComputedStyle(document.querySelector(s)),r=s=>document.querySelector(s).getBoundingClientRect();return{coarse:matchMedia('(pointer: coarse)').matches,footOpacity:c('[data-transcript-answer-foot]').opacity,attach:r('[data-composer-attach]').width,send:r('[data-composer-send]').width,sendRadius:c('[data-composer-send]').borderRadius}})()`,
		);
		console.log("STAGE3_TOUCH", JSON.stringify(touch));
		assert.equal(touch.coarse, true);
		assert.equal(touch.footOpacity, "1");
		assert.ok(touch.attach >= 35.5 && touch.send >= 35.5, "touch targets are at least 36px");
		assert.equal(touch.sendRadius, "50%");
		assert.deepEqual(server.errors, []);
	},
);

it(
	"stage 3: the composer grows with a long draft, caps its height and keeps the send control inside",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "tswy-chat-ui-growth-"));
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
			const provider = await testModelProvider(server, { workspace: home, by: page.as }, ctx);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Composer growth",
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
		await b.wait(`!!document.querySelector('[data-composer-field]')`);
		await b.evaluate("document.activeElement instanceof HTMLElement && document.activeElement.blur()");
		await pause(200);
		const read = () =>
			b.evaluate<{
				field: number;
				footerBottom: number;
				sendRight: number;
				fieldRight: number;
				sendBottom: number;
				fieldBottom: number;
				text: number;
				overflow: number;
				send: boolean;
			}>(
				`(() => {const f=document.querySelector('[data-composer-field]').getBoundingClientRect(),o=document.querySelector('[data-composer-footer]').getBoundingClientRect(),s=document.querySelector('[data-composer-send]').getBoundingClientRect(),p=document.querySelector('[data-composer-field] [data-message]');return{field:f.height,footerBottom:o.bottom,sendRight:s.right,fieldRight:f.right,sendBottom:s.bottom,fieldBottom:f.bottom,text:p.innerText.length,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,send:!document.querySelector('[data-composer-send]').disabled}})()`,
			);
		const before = await read();
		await b.click("[data-message]");
		const draft = "输入框应该随着内容自然增高，但不会无限占据整个对话空间。".repeat(46);
		await b.call("Input.insertText", { text: draft });
		await b.wait(`!document.querySelector('[data-composer-send]').disabled`);
		await pause(250);
		const after = await read();
		console.log("GROWTH", JSON.stringify({ before, after }));
		assert.ok(after.field > before.field + 50, `field grew from ${before.field} to ${after.field}`);
		assert.ok(after.field < 320, `field is capped within the conversation: ${after.field}`);
		assert.ok(Math.abs(after.footerBottom - before.footerBottom) < 1, "footer stays anchored to the bottom");
		assert.ok(
			after.sendRight <= after.fieldRight + 0.5 && after.sendBottom <= after.fieldBottom + 0.5,
			"send sits inside the grown field",
		);
		assert.ok(after.text > 1000 && after.send && after.overflow === 0);
		await b.screenshot(join(shots, "stage3-composer-growth.png"));
		assert.deepEqual(server.errors, []);
	},
);

// Drag through more than one level: only release should change the native picker's saved value.
async function checkSlider(b: Awaited<ReturnType<typeof openPage>>["browser"]) {
	const slider = "[data-tswy-scale] input";
	const picker = "[data-composer-footer] [data-providers-thinking]";
	const field = `document.querySelector('${slider}')`;
	const label = `document.querySelector('${picker}')`;
	await b.wait(`${field}?.getAttribute('aria-valuetext')==='medium'`);
	const r = await b.box(slider);
	const y = r.y + r.height / 2;
	for (const sel of [
		"[data-composer-footer] [data-providers-name]",
		`${picker} > span`,
		'[data-figure="context"] [data-figure-value]',
	]) {
		const box = await b.box(sel);
		assert.ok(Math.abs(box.y + box.height / 2 - y) < 1, `footer row is centred: ${sel}`);
	}
	const dispatch = (type: string, x: number) =>
		b.call("Input.dispatchMouseEvent", {
			type,
			x,
			y,
			button: "left",
			buttons: type === "mouseReleased" ? 0 : 1,
			clickCount: 1,
		});
	await dispatch("mousePressed", r.x + r.width / 2);
	await dispatch("mouseMoved", r.x + 6);
	await b.wait(`${label}.dataset.tswyPreview==='off'`);
	await dispatch("mouseMoved", r.x + r.width - 5);
	await b.wait(`${label}.dataset.tswyPreview==='max'`);
	assert.equal((await b.box(slider)).x, r.x);
	assert.match(await b.evaluate<string>(`${label}.textContent`), /medium/);
	await dispatch("mouseReleased", r.x + r.width - 5);
	await b.wait(`${label}.innerText==='max' && !${label}.dataset.tswyPreview`);
	await b.evaluate(`${field}.focus()`);
	for (const type of ["keyDown", "keyUp"])
		await b.call("Input.dispatchKeyEvent", { type, key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
	await b.wait(`${label}.innerText==='xhigh' && !${label}.dataset.tswyPreview`);
	await b.click(picker);
	await b.wait(`!!document.querySelector('[data-providers-level="medium"]')`);
	await b.click('[data-providers-level="medium"]');
	await b.wait(`${field}.getAttribute('aria-valuetext')==='medium' && ${label}.dataset.tswyLevel==='🤔'`);
}
