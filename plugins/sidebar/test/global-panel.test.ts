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

it(
	"keeps things out of the Projects list and opens Pi's own in the Global panel",
	{ skip: BROWSER_SKIP },
	async (t) => {
		await mkdir(shots, { recursive: true });
		const dir = await mkdtemp(join(tmpdir(), "tswy-sidebar-global-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const root = join(dir, "sidebar");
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
			const provider = await testModelProvider(server, { workspace: home, by: page.as, script: ["Ready."] }, ctx);
			const session = sessionOf(
				(
					await makeWorkspace(
						things,
						SessionWorkspace,
						{
							workspace: home,
							name: "Global panel",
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
		await b.wait(`!!document.querySelector('[data-sidebar-tab="projects"]')`);
		// The native rail's own switch: show every level's things, so the tree would list Pi's under a "Global" label.
		await b.evaluate(`(() => {
			const person = Object.keys(localStorage).find((key) => key.startsWith("pi.page-slot:"))?.split(":")[1];
			localStorage.setItem(\`pi.page-slot:\${person}:pi.coding.sidebar:\`, JSON.stringify({ version: 1, lastUse: Date.now(), value: { things: "all" } }));
			return person;
		})()`);
		await b.reload();
		await b.wait(`!!document.querySelector('[data-sidebar-tab="projects"]')`);
		await b.click('[data-sidebar-tab="projects"]');
		await b.wait(`!!document.querySelector('[data-coding-places] [data-coding-item-of="session"]')`);
		await pause(300);
		const tree = await b.evaluate<{ labels: number; global: number; inherited: number; text: string }>(
			`(() => { const rail = document.querySelector('[data-coding-rail]'); return {
				labels: rail.querySelectorAll('[data-coding-things-label]').length,
				global: Array.from(rail.querySelectorAll('[data-coding-thing]')).filter((row) => row.closest('[data-coding-level]')?.getAttribute('data-coding-level') === ${JSON.stringify(pi)}).length,
				inherited: rail.querySelectorAll('[data-coding-places] [data-coding-things-fold="above"]').length,
				text: rail.innerText,
			}; })()`,
		);
		console.log("TREE", JSON.stringify(tree));
		assert.equal(tree.labels, 0, "the Projects list draws no Global label");
		assert.equal(tree.global, 0, "the Projects list draws none of Pi's own things");
		assert.equal(tree.inherited, 0, "a place's own inherited things are hidden too");
		await b.screenshot(join(shots, "global-projects.png"));

		await b.click("[data-sidebar-global-toggle]");
		await b.wait(`!!document.querySelector('[data-sidebar-global] [data-coding-thing]')`);
		await pause(200);
		const panel = await b.evaluate<{
			rows: number;
			groups: number;
			labels: number;
			title: string;
			tabs: number;
			text: string;
		}>(
			`(() => { const panel = document.querySelector('[data-sidebar-global]'); return {
				rows: panel.querySelectorAll('[data-coding-thing]').length,
				groups: panel.querySelectorAll('[data-sidebar-global-group]').length,
				labels: panel.querySelectorAll('[data-coding-things-label]').length,
				title: document.querySelector('[data-sidebar-global-head]').innerText,
				tabs: document.querySelectorAll('[data-sidebar-tab]').length,
				text: panel.innerText,
			}; })()`,
		);
		assert.ok(panel.rows >= 1, "the panel lists Pi's things");
		assert.ok(panel.text.includes("Session defaults"), panel.text);
		assert.equal(panel.labels, 0);
		assert.equal(panel.tabs, 0, "the panel replaces the view tabs");
		assert.ok(panel.title.length > 0);
		await b.screenshot(join(shots, "global-panel.png"));

		// A group of several things folds: its rows show only while open.
		if (panel.groups > 0) {
			const before = await b.evaluate(
				`document.querySelectorAll('[data-sidebar-global] [data-coding-thing]').length`,
			);
			await b.click("[data-sidebar-global-group] button");
			await b.wait(`document.querySelectorAll('[data-sidebar-global] [data-coding-thing]').length > ${before}`);
			await pause(150);
			await b.screenshot(join(shots, "global-panel-open.png"));
		}

		// A row's own menu keeps Escape: the first Escape closes the menu, the panel stays.
		await b.click(
			"[data-sidebar-global] [data-coding-thing] + * [data-coding-more], [data-sidebar-global] [data-coding-more]",
		);
		await b.wait(`!!document.querySelector('[role="menu"]')`);
		await b.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await b.call("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await b.wait(`!document.querySelector('[role="menu"]')`);
		assert.ok(
			await b.evaluate(`!!document.querySelector('[data-sidebar-global]')`),
			"the panel stays open behind its row's menu",
		);

		await b.click("[data-sidebar-global-back]");
		await b.wait(
			`!document.querySelector('[data-sidebar-global]') && !!document.querySelector('[data-sidebar-tab="projects"][aria-selected="true"]')`,
		);

		// Escape goes back too: the panel takes the keyboard when it opens, and gives it back when it closes.
		await b.click("[data-sidebar-global-toggle]");
		await b.wait(`!!document.querySelector('[data-sidebar-global] [data-coding-thing]')`);
		await b.wait(`document.activeElement === document.querySelector('[data-sidebar-global-back]')`);
		await b.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await b.call("Input.dispatchKeyEvent", {
			type: "keyUp",
			key: "Escape",
			code: "Escape",
			windowsVirtualKeyCode: 27,
		});
		await b.wait(`!document.querySelector('[data-sidebar-global]')`);
		await b.wait(`document.activeElement === document.querySelector('[data-sidebar-global-toggle]')`);
		assert.deepEqual(server.errors, []);
		assert.deepEqual(b.errors, []);
	},
);
