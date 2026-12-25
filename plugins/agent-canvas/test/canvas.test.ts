import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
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

const shots = join(import.meta.dirname, "..", "docs", "screenshots");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function openCanvasPage(t: { after(fn: () => Promise<void>): void }, width: number, height: number) {
	await mkdir(shots, { recursive: true });
	const dir = await mkdtemp(join(tmpdir(), "tswy-agent-canvas-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const root = join(dir, "plugin");
	await cp(join(import.meta.dirname, ".."), root, {
		recursive: true,
		filter: (s) =>
			!s.endsWith("node_modules") && !s.endsWith("/test") && !s.endsWith("/.git") && !s.endsWith("/docs"),
	});
	const page = await openPage(
		{
			plugins: [TEST_MODEL_PROVIDER, root],
			viewport: { width, height, phone: false },
			as: owner,
			allowWarnings: "test provider",
			colorScheme: "light",
		},
		ctx,
	);
	t.after(() => page.close(ctx));
	const by = { kind: "person", person: page.as.person } as const;
	const { pi, home, session } = await page.server.host.root(async (c) => {
		const things = await c.get(Things, {});
		const pi = await things.pi({}, c);
		const home = (
			await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Canvas Playground", by, input: { folder: ids.folder(dir) } },
				c,
			)
		).workspace;
		const provider = await testModelProvider(page.server, { workspace: pi, by: page.as, script: ["Ready."] }, ctx);
		const session = sessionOf(
			(
				await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: home,
						name: "Canvas session",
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
	await page.browser.wait(`!!document.querySelector('[data-agent-canvas-open]')`);
	return page;
}

it(
	"opens beside a session through the session bar, stays stacked in a narrow pane, and shows the empty state in both themes",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const page = await openCanvasPage(t, 1440, 900);
		const { browser: b, server } = page;
		await b.click("[data-agent-canvas-open]");
		await b.wait(`!!document.querySelector('[data-agent-canvas][data-agent-canvas-state="ready"]')`);
		await b.wait(`!!document.querySelector('[data-agent-node="main"]')`);
		await pause(400);
		const state = (await b.evaluate(`(() => {
			const root = document.querySelector('[data-agent-canvas]');
			return {
				main: root.querySelectorAll('[data-agent-node="main"]').length,
				subs: root.querySelectorAll('[data-agent-node]:not([data-agent-node="main"])').length,
				empty: root.querySelector('[data-agent-empty]')?.textContent ?? "",
				title: root.querySelector('header')?.textContent ?? "",
				stacked: root.hasAttribute('data-agent-stacked'),
				zoomButton: !!root.querySelector('[data-agent-zoom-label]'),
			};
		})()`)) as {
			main: number;
			subs: number;
			empty: string;
			title: string;
			stacked: boolean;
			zoomButton: boolean;
		};
		assert.equal(state.main, 1);
		assert.equal(state.subs, 0);
		assert.ok(state.empty.length > 0);
		assert.ok(state.title.includes("Agent"));
		assert.equal(state.stacked, true, "a 440px side pane uses the vertical tree list");
		assert.equal(state.zoomButton, false);
		// The active subagent conversation stays beside the main transcript; our pane does not cover it.
		assert.ok(await b.evaluate(`!!document.querySelector('[data-coding-session]')`));
		await b.screenshot(join(shots, "empty-light.png"));
		await b.colorScheme("dark");
		await pause(250);
		await b.screenshot(join(shots, "empty-dark.png"));
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);

it(
	"zooms with the wheel, pans blank space, fits, resets and restores its saved view after reload",
	{ skip: BROWSER_SKIP },
	async (t) => {
		const page = await openCanvasPage(t, 1920, 1080);
		const { browser: b, server } = page;
		await b.click("[data-agent-canvas-open]");
		await b.wait(`!!document.querySelector('[data-agent-node="main"]')`);
		await b.wait(`!!document.querySelector('[data-agent-zoom-label]')`);
		await pause(400);
		assert.equal(
			await b.evaluate(`document.querySelector('[data-agent-canvas]').hasAttribute('data-agent-stacked')`),
			false,
			"a wide window gives the canvas enough room to pan and zoom",
		);
		const zoomText = () => b.text("[data-agent-zoom-label]");
		const worldTransform = () => b.evaluate(`document.querySelector('[data-agent-canvas-world]').style.transform`);
		const fit = await zoomText();
		assert.match(fit, /^\d+%$/);

		// Wheel over the viewport zooms without scrolling the transcript or the page.
		const box = await b.box("[data-agent-canvas-viewport]");
		const beforeScroll = await b.evaluate(`document.querySelector('[data-transcript], main')?.scrollTop ?? 0`);
		await b.call("Input.dispatchMouseEvent", {
			type: "mouseWheel",
			x: box.x + box.width / 2,
			y: box.y + box.height / 2,
			deltaX: 0,
			deltaY: -160,
		});
		await pause(150);
		assert.notEqual(await zoomText(), fit);
		const afterScroll = await b.evaluate(`document.querySelector('[data-transcript], main')?.scrollTop ?? 0`);
		assert.equal(afterScroll, beforeScroll, "wheel zoom inside the canvas leaves the transcript scroll alone");

		// Buttons: reset to 100%, zoom out, zoom in, fit.
		await b.click("[data-agent-zoom-label]");
		await pause(100);
		assert.equal(await zoomText(), "100%");
		await b.click("[data-agent-zoom-out]");
		await pause(100);
		assert.notEqual(await zoomText(), "100%");
		await b.click("[data-agent-zoom-in]");
		await pause(100);
		await b.click("[data-agent-fit]");
		await pause(100);
		assert.equal(await zoomText(), fit);
		await b.click("[data-agent-auto-layout]");
		await pause(100);
		assert.equal(await zoomText(), fit);

		// Drag blank space: the world translate changes and the main node is not selected by the drag.
		const before = await worldTransform();
		const startX = box.x + box.width * 0.84;
		const startY = box.y + box.height * 0.82;
		await b.call("Input.dispatchMouseEvent", {
			type: "mousePressed",
			x: startX,
			y: startY,
			button: "left",
			buttons: 1,
			clickCount: 1,
		});
		await b.call("Input.dispatchMouseEvent", {
			type: "mouseMoved",
			x: startX - 80,
			y: startY - 45,
			button: "left",
			buttons: 1,
		});
		await b.call("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x: startX - 80,
			y: startY - 45,
			button: "left",
			buttons: 0,
			clickCount: 1,
		});
		await pause(200);
		const after = await worldTransform();
		assert.notEqual(after, before, "dragging empty space pans the canvas");
		assert.equal(
			await b.evaluate(`document.querySelector('[data-agent-node="main"]').hasAttribute('data-selected')`),
			false,
		);
		await b.click("[data-agent-zoom-in]");
		await pause(100);
		const savedZoom = await zoomText();
		const savedTransform = await worldTransform();
		await pause(350);

		// Reload: the stored page slot brings the same zoom and offset back (reopening the pane if the area did not).
		await b.reload();
		await b.wait(`!!document.querySelector('[data-agent-canvas-open]')`);
		if (!(await b.evaluate(`!!document.querySelector('[data-agent-canvas]')`))) {
			await b.click("[data-agent-canvas-open]");
		}
		await b.wait(`!!document.querySelector('[data-agent-node="main"]')`);
		await pause(300);
		assert.equal(await zoomText(), savedZoom);
		assert.equal(await worldTransform(), savedTransform, "zoom and pan are restored from the stored view");
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
