import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ReadAt, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { lists, pin } from "../plugin.ts";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
it("selects ranges and groups without navigating, protects running sessions, writes only selected marks", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi");
	const children = ["Alpha", "Beta", "Gamma", "Live"].map((name, index) => ({
		workspace: ids.workspace(name),
		name,
		kind: SessionWorkspace.name,
		facts: {
			attention: index === 3 ? ("working" as const) : ("none" as const),
			touchedAt: ids.epochMs(20 - index),
			summary: { main: ROOT_MAIN, run: "idle", busy: index === 3 ? 1 : 0, answeredAt: 12 },
		},
	}));
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				name: "Root",
				kind: ids.kind("pi.things.pi"),
				children,
				archived: [
					{
						workspace: ids.workspace("Old"),
						name: "Old",
						kind: SessionWorkspace.name,
						parent: pi,
						archivedAt: ids.epochMs(31),
					},
				],
			},
			answers(call) {
				if (call.method === "archiveWorkspace") {
					if ((call.args as { workspace: string }).workspace === "Alpha") throw new Error("denied");
					return null;
				}
				return undefined;
			},
			selections: Object.entries(lists).map(([key, selection]) => ({
				selection,
				workspace: pi,
				rows: (key === "inbox" ? children.slice(0, 3) : key === "working" ? children.slice(3) : []).map(
					(r) => r.workspace,
				),
			})),
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const card = (name: string) => document.querySelector<HTMLElement>(`[data-bulk-id="${name}"]`)!;
		const bar = () => document.querySelector<HTMLElement>("[data-bulk-bar]")!;
		const count = (n: number) =>
			waitFor(() => assert.equal(document.querySelectorAll("[data-bulk-selected]").length, n));
		await waitFor(() => assert.ok(card("Live")));
		const url = page.history.url;
		assert.deepEqual(
			Array.from(
				document.querySelectorAll<HTMLElement>("[data-sidebar-group]"),
				(node) => node.dataset.sidebarGroup,
			).slice(0, 2),
			["working", "inbox"],
		);
		const inbox = () => document.querySelector<HTMLElement>("[data-sidebar-head=inbox] button")!;
		await page.user.click(inbox());
		assert.equal(inbox().getAttribute("aria-expanded"), "false");
		assert.equal(card("Beta"), null);
		assert.ok(card("Live"));
		await page.user.click(page.screen.getByRole("tab", { name: "Projects" }));
		await page.user.keyboard("{ArrowLeft}");
		await waitFor(() => assert.equal(inbox()?.getAttribute("aria-expanded"), "false"));
		assert.equal(document.querySelectorAll("[data-coding-browse]").length, 1);
		await page.user.click(inbox());
		await page.user.click(await page.screen.findByRole("button", { name: "Select sessions" }));
		await waitFor(() => assert.ok(bar()));
		assert.ok(!bar().closest("[data-sidebar-scroll]"), "bulk commands have their own space below the scrolling list");
		await page.user.click(card("Beta"));
		await count(1);
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!bar()));
		assert.equal(page.history.url, url);

		fireEvent.click(card("Alpha").querySelector("a")!, { metaKey: true });
		await count(1);
		fireEvent.click(card("Gamma"), { shiftKey: true });
		await count(3);
		assert.equal(page.history.url, url);
		await page.user.click(page.screen.getByText("Deselect group"));
		await count(0);
		await page.user.click(
			within(document.querySelector<HTMLElement>('[data-sidebar-group="inbox"]')!).getByText("Select group"),
		);
		await count(3);
		await page.user.click(card("Live"));
		await count(4);
		await page.user.click(within(bar()).getByText("Pin"));
		assert.match(within(bar()).getByRole("alert").textContent ?? "", /Live/);
		assert.equal(page.log.calls.filter((c) => (c.args as { mark?: string })?.mark === pin.name).length, 0);
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!bar()));
		// jsdom dispatches a click even if a portal's pointerdown was captured by its React ancestor.
		// Detect the invalid capture itself, before relying on any menu action's outcome.
		const beta = card("Beta");
		const captures: number[] = [];
		beta.setPointerCapture = (id) => {
			captures.push(id);
		};
		fireEvent.pointerDown(beta, { pointerId: 11, button: 0, pointerType: "mouse" });
		fireEvent.pointerUp(beta, { pointerId: 11, button: 0, pointerType: "mouse" });
		assert.deepEqual(captures.splice(0), [11]);
		await page.user.pointer({ keys: "[MouseRight]", target: beta.querySelector("a")! });
		const select = await page.screen.findByRole("menuitem", { name: "Select sessions" });
		assert.ok(!beta.contains(select));
		for (const item of page.screen.getAllByRole("menuitem")) {
			fireEvent.pointerDown(item, { pointerId: 22, button: 0, pointerType: "mouse" });
			fireEvent.pointerUp(item, { pointerId: 22, button: 0, pointerType: "mouse" });
		}
		assert.deepEqual(captures, [], "card captured a portaled menu press");
		await page.user.click(page.screen.getByRole("menuitem", { name: "Rename" }));
		await waitFor(() => assert.ok(beta.querySelector("input")));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!beta.querySelector("input")));
		await page.user.click(beta.querySelector<HTMLElement>("[data-coding-more]")!);
		await page.user.click(await page.screen.findByRole("menuitem", { name: "Select sessions" }));
		assert.deepEqual(captures, []);
		await count(1);
		await page.user.click(within(card("Gamma")).getByRole("checkbox"));
		await count(2);
		await page.user.click(within(bar()).getByText("Mark read"));
		await waitFor(() => assert.ok(!bar()));
		assert.deepEqual(
			page.log.calls.filter((c) => (c.args as { mark?: string })?.mark === ReadAt.name).map((c) => c.args),
			["Beta", "Gamma"].map((row) => ({ row, workspace: row, mark: ReadAt.name, value: 12 })),
		);
		fireEvent.click(card("Alpha"), { metaKey: true });
		await count(1);
		await page.user.click(card("Beta"));
		await count(2);
		await page.user.click(within(bar()).getByText("Archive (2)"));
		await waitFor(() => assert.match(bar()?.querySelector('[role="alert"]')?.textContent ?? "", /Alpha/));
		await count(1);
		assert.ok(card("Alpha").hasAttribute("data-bulk-selected"));
		await page.user.keyboard("{Escape}");
		await page.user.click(document.querySelector<HTMLElement>('[data-sidebar-group="archived"] button')!);
		await waitFor(() => assert.ok(card("Old")));
		fireEvent.click(card("Old"), { metaKey: true });
		await count(1);
		await page.user.click(within(bar()).getByText("Unarchive (1)"));
		await waitFor(() => assert.ok(!bar()));
		assert.deepEqual(
			page.log.calls.filter((c) => c.method === "archiveWorkspace").map((c) => c.args),
			[
				{ workspace: "Alpha", archived: true },
				{ workspace: "Beta", archived: true },
				{ workspace: "Old", archived: false },
			],
		);
		fireEvent.click(card("Beta"), { metaKey: true });
		await count(1);
		await page.user.click(within(bar()).getByText("Pin"));
		await waitFor(() => assert.ok(document.querySelector('[data-sidebar-group="pinned"] [data-bulk-id="Beta"]')));
		fireEvent.click(card("Beta"), { metaKey: true });
		await count(1);
		await page.user.selectOptions(within(bar()).getByRole("combobox"), "working");
		await waitFor(() => assert.ok(document.querySelector('[data-sidebar-group="working"] [data-bulk-id="Beta"]')));
		await waitFor(() => assert.ok(!bar()));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
