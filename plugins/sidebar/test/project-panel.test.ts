import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, MyMarks, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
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
import { appearance, pin } from "../plugin.ts";

const shots = join(import.meta.dirname, "..", "docs", "screenshots");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("draws the Projects panel with a fuller tree", { skip: BROWSER_SKIP }, async (t) => {
	await mkdir(shots, { recursive: true });
	const dir = await mkdtemp(join(tmpdir(), "tswy-sidebar-projects-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	// Load the sibling Agent Room contract from the same tree as the sidebar, not an isolated sidebar copy.
	const root = join(import.meta.dirname, "..");
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root, join(root, "..", "agent-room")],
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
	const plan = [
		{ name: "Pi-Roam 改造", look: "#EE8543:codeIcon", sessions: ["插件调研", "Pi-Roam 开发", "侧栏重设计"] },
		{ name: "pi-roam-chat-ui", look: "#4686EF:layersIcon", sessions: ["文件路径链接", "用户消息复制"] },
		{ name: "notes", look: "#66A343:🌱", sessions: ["Reading list"] },
	];
	const looks = new Map<WorkspaceId, string>();
	const { pi, opened } = await server.host.root(async (c) => {
		const things = await c.get(Things, {});
		const pi = await things.pi({}, c);
		const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: ["Ready."] }, ctx);
		let opened: { home: WorkspaceId; session: WorkspaceId } | undefined;
		for (const [index, entry] of plan.entries()) {
			const home = (
				await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name: entry.name, by, input: { folder: ids.folder(dir) } },
					c,
				)
			).workspace;
			looks.set(home, entry.look);
			for (const [at, name] of entry.sessions.entries()) {
				const session = sessionOf(
					(
						await makeWorkspace(
							things,
							SessionWorkspace,
							{
								workspace: home,
								name,
								by,
								input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
							},
							c,
						)
					).workspace,
				);
				if (index === 0 && at === 1) opened = { home, session };
			}
		}
		if (opened === undefined) throw new Error("no session made");
		return { pi, opened };
	}, ctx);
	// A mark is a person's own: the project looks are written as the signed-in person.
	const client = await server.client(page.as, ctx);
	await client.root(async (c) => {
		const marks = await c.get(MyMarks, {});
		for (const [row, value] of looks) await marks.set({ workspace: row, row, mark: appearance.name, value }, c);
	}, ctx);
	await page.open(`/w/${pi}/${opened.home}/${opened.session}`);
	await b.wait(`!!document.querySelector('[data-sidebar-tab="projects"]')`);
	await b.evaluate(`(() => {
		const person = Object.keys(localStorage).find((key) => key.startsWith("pi.page-slot:"))?.split(":")[1];
		localStorage.setItem(\`pi.page-slot:\${person}:pi.coding.sidebar:\`, JSON.stringify({ version: 1, lastUse: Date.now(), value: { things: "content" } }));
		return person;
	})()`);
	await b.reload();
	await b.wait(`!!document.querySelector('[data-sidebar-tab="projects"]')`);
	await b.click('[data-sidebar-tab="projects"]');
	await b.wait(`!!document.querySelector('[data-coding-places] [data-coding-item-of="session"]')`);
	// Framelift, an installed plugin here, draws a chat bubble on session rows without a fold over three columns and a
	// 12px step. This rail must keep its own look, even with that stylesheet after ours.
	await b.evaluate(`(() => {
		const style = document.createElement("style");
		style.dataset.testConflict = "framelift";
		style.textContent = \`
			[data-coding-rail][data-coding-rail] { --rail-step: 12px; }
			[data-coding-item-of="session"] > :first-child:not(:has(> [data-coding-fold])),
			[data-coding-pinned-item] > :first-child:not(:has(> [data-coding-fold])),
			[data-coding-archived-row] > :first-child:not(:has(> span:first-child > svg)) { grid-template-columns: var(--semantic-dimension-size-icon) minmax(0, 1fr) fit-content(40%); }
			[data-coding-item-of="session"] > :first-child:not(:has(> [data-coding-fold]))::before,
			[data-coding-pinned-item] > :first-child:not(:has(> [data-coding-fold]))::before,
			[data-coding-archived-row] > :first-child:not(:has(> span:first-child > svg))::before { inline-size: var(--semantic-dimension-size-icon); block-size: var(--semantic-dimension-size-icon); background: var(--semantic-color-icon-secondary); content: ""; }
		\`;
		document.head.append(style);
		return true;
	})()`);
	const sessionLook = (await b.evaluate(`(() => {
		const item = document.querySelector('[data-coding-places] [data-coding-item-of="session"]');
		const line = item.firstElementChild;
		const before = getComputedStyle(line, "::before");
		return {
			content: before.content,
			columns: getComputedStyle(line).gridTemplateColumns.split(" ").filter(Boolean).length,
			step: getComputedStyle(document.querySelector("[data-sidebar-tab]").closest("nav")).getPropertyValue("--rail-step").trim(),
		};
	})()`)) as { content: string; columns: number; step: string };
	assert.equal(sessionLook.content, "none");
	assert.equal(sessionLook.columns, 2);
	assert.notEqual(sessionLook.step, "12px");
	await pause(500);
	await b.screenshot(join(shots, "projects-light.png"));
	await b.click('[data-sidebar-tab="sessions"]');
	await b.wait(`!!document.querySelector('[data-sidebar-session]')`);
	await pause(400);
	await b.screenshot(join(shots, "sessions-light.png"));
	await b.click('[data-sidebar-tab="projects"]');
	await b.wait(`!!document.querySelector('[data-coding-places] [data-coding-item-of="session"]')`);
	await b.colorScheme("dark");
	await pause(400);
	await b.screenshot(join(shots, "projects-dark.png"));
	// Even with the native setting on "all", the Projects tree hides every level's things (a project's Session defaults
	// and inherited group) and a session gets no fold column; it still starts exactly under its project's name.
	await b.evaluate(`(() => {
		const key = Object.keys(localStorage).find((k) => k.startsWith("pi.page-slot:") && k.includes(":pi.coding.sidebar:"));
		const raw = JSON.parse(localStorage.getItem(key));
		raw.value = { ...(raw.value ?? {}), things: "all" };
		localStorage.setItem(key, JSON.stringify(raw));
		return true;
	})()`);
	await b.reload();
	await b.wait(`!!document.querySelector('[data-sidebar-tab="projects"]')`);
	// The flat Sessions view keeps the native fold lead with all things shown: its avatar sits in its own column and
	// never covers a session's name. Hiding things in the Projects tree must not strip this lead from the sessions list.
	await b.wait(`!!document.querySelector('[data-sidebar-sessions] [data-sidebar-session]')`);
	const listRow = (await b.evaluate(`(() => {
		const card = document.querySelector('[data-sidebar-sessions] [data-sidebar-session]');
		const avatar = card.querySelector('[data-logo-button]');
		const name = card.querySelector('[data-coding-row-name]');
		const line = name.closest('a[data-coding-row]')?.parentElement;
		return {
			fold: !!line?.querySelector('[data-coding-fold]'),
			gap: Math.round((name.getBoundingClientRect().left - avatar.getBoundingClientRect().right) * 10) / 10,
		};
	})()`)) as { fold: boolean; gap: number };
	assert.equal(listRow.fold, true, "the Sessions view keeps its fold lead with all things shown");
	assert.ok(listRow.gap > 0, `the Sessions view's avatar leaves room for the name (${listRow.gap}px)`);
	await b.click('[data-sidebar-tab="projects"]');
	await b.wait(`!!document.querySelector('[data-coding-places] [data-coding-item-of="session"]')`);
	await pause(500);
	const aligned = (await b.evaluate(`(() => {
		const place = document.querySelector('[data-coding-places] [data-coding-item-of="place"] [data-coding-row-name]');
		const session = document.querySelector('[data-coding-places] [data-coding-item-of="session"] [data-coding-row-name]');
		const line = session.closest('[data-coding-item-of="session"]').firstElementChild;
		const tree = document.querySelector("[data-coding-places]");
		return {
			diff: Math.abs(place.getBoundingClientRect().left - session.getBoundingClientRect().left),
			columns: getComputedStyle(line).gridTemplateColumns.split(" ").filter(Boolean).length,
			fold: !!line.querySelector(":scope > [data-coding-fold]"),
			things: tree.querySelectorAll(
				"[data-coding-item]:not([data-coding-item-of]), [data-coding-thing], [data-coding-things-label], [data-coding-things-fold]",
			).length,
		};
	})()`)) as { diff: number; columns: number; fold: boolean; things: number };
	assert.ok(aligned.diff < 0.6, `session starts under its project name (${aligned.diff}px apart)`);
	assert.equal(aligned.columns, 2);
	assert.equal(aligned.fold, false);
	assert.equal(aligned.things, 0);
	// A running session paints the travelling trace on its row (blue) and on its project's card (amber); when the mark
	// goes both traces do too. The mark is the native one the rail reads (`data-session-mark="working"`).
	const running = (await b.evaluate(`(() => {
		const item = document.querySelector('[data-coding-places] [data-coding-item-of="session"]');
		const line = item.firstElementChild;
		const card = item.closest('[data-coding-item-of="place"]');
		const mark = document.createElement("span");
		mark.dataset.sessionMark = "working";
		mark.setAttribute("role", "img");
		line.append(mark);
		const lineAfter = getComputedStyle(line, "::after");
		const cardAfter = getComputedStyle(card, "::after");
		const out = {
			lineContent: lineAfter.content,
			lineAnimation: lineAfter.animationName,
			lineColor: getComputedStyle(line).getPropertyValue("--sidebar-run-color").trim(),
			cardContent: cardAfter.content,
			cardAnimation: cardAfter.animationName,
			cardColor: getComputedStyle(card).getPropertyValue("--sidebar-run-color").trim(),
		};
		mark.remove();
		return {
			...out,
			restingLine: getComputedStyle(line, "::after").content,
			restingCard: getComputedStyle(card, "::after").content,
		};
	})()`)) as {
		lineContent: string;
		lineAnimation: string;
		lineColor: string;
		cardContent: string;
		cardAnimation: string;
		cardColor: string;
		restingLine: string;
		restingCard: string;
	};
	assert.equal(running.lineContent, '""');
	assert.equal(running.cardContent, '""');
	assert.notEqual(running.lineAnimation, "none");
	assert.notEqual(running.cardAnimation, "none");
	assert.notEqual(running.lineColor, "");
	assert.notEqual(running.cardColor, "");
	assert.notEqual(running.lineColor, running.cardColor);
	assert.equal(running.restingLine, "none");
	assert.equal(running.restingCard, "none");
	// The native Pinned section stays mounted while folded; its session must not reappear in Places.
	await client.root(async (c) => {
		const marks = await c.get(MyMarks, {});
		await marks.set({ workspace: opened.session, row: opened.session, mark: pin.name, value: true }, c);
	}, ctx);
	await b.wait(`!!document.querySelector('[data-coding-pinned-item="${opened.session}"]')`);
	await b.click("[data-sidebar-head=pinned] button");
	await b.wait(`document.querySelector('[data-coding-pinned]').getBoundingClientRect().height===0`);
	assert.equal(
		await b.evaluate(
			`document.querySelectorAll('[data-coding-places] [data-coding-row="${opened.session}"]').length`,
		),
		0,
	);
	await b.click("[data-sidebar-head=pinned] button");
	await b.wait(`document.querySelector('[data-coding-pinned]').getBoundingClientRect().height>0`);
	await b.click("[data-sidebar-action=collapse]");
	await b.wait(`!document.querySelector('[data-coding-fold][aria-expanded=true]')`);
	assert.equal(await b.evaluate(`document.querySelectorAll('[data-coding-browse]').length`), 1);
	assert.deepEqual(server.errors, []);
	assert.deepEqual(b.errors, []);
});
