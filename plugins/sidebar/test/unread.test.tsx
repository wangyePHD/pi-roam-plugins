import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, type StandInPlace } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { lists, pin } from "../plugin.ts";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
const pi = ids.workspace("pi");
function session(
	name: string,
	read: number,
	attention: "working" | "needs-you" | "none" | "failed" = "none",
	pinned = false,
): StandInPlace {
	return {
		name,
		workspace: ids.workspace(name),
		kind: SessionWorkspace.name,
		marks: { ...(read ? { [ReadAt.name]: read } : {}), ...(pinned ? { [pin.name]: true } : {}) },
		facts: {
			attention,
			touchedAt: ids.epochMs(12),
			summary: { main: ROOT_MAIN, run: "idle", busy: 0, answeredAt: 12 },
		},
	};
}
it("renders live unread marks in both rails, counts folded descendants and keeps status priority", async () => {
	localStorage.clear();
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: ids.workspace("outer"),
						kind: Project.name,
						name: "Outer",
						children: [
							{
								workspace: ids.workspace("inner"),
								kind: Project.name,
								name: "Inner",
								children: [
									session("reply", 2),
									session("first", 0),
									session("read", 12),
									session("busy", 1, "working"),
									session("question", 1, "needs-you"),
									session("failure", 1, "failed"),
									session("star", 1, "none", true),
								],
							},
						],
					},
				],
			},
			selections: Object.entries(lists).map(([key, selection]) => ({
				selection,
				workspace: pi,
				rows: (
					{
						answers: ["star", "reply", "first", "busy", "failure", "question"],
						pinned: ["star"],
						working: ["busy"],
						inbox: ["read", "reply", "first", "question", "failure"],
					}[key] ?? []
				).map((id) => ids.workspace(id)),
			})),
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const card = (name: string) => document.querySelector(`[data-sidebar-session="${name}"]`);
		const mark = (name: string) =>
			card(name)?.querySelector("[data-session-mark]")?.getAttribute("data-session-mark");
		await waitFor(() => assert.equal(mark("reply"), "unread"));
		assert.equal(mark("first"), "unread");
		assert.equal(mark("busy"), "working");
		assert.ok(card("busy")?.querySelector("[data-sidebar-running]"));
		assert.equal(document.querySelectorAll("[data-sidebar-running]").length, 1);
		page.behavior.setFacts(ids.workspace("busy"), {
			attention: "none",
			touchedAt: ids.epochMs(13),
			summary: { main: ROOT_MAIN, run: "idle", busy: 0, answeredAt: 13 },
		});
		await waitFor(() => assert.equal(mark("busy"), "unread"));
		assert.equal(card("busy")?.querySelector("[data-sidebar-running]"), null);
		assert.equal(mark("failure"), "failed");
		assert.equal(mark("read"), undefined);
		assert.ok(card("question")?.querySelector("strong"));
		const click = async (selector: string) => {
			const el = document.querySelector<HTMLElement>(selector);
			assert.ok(el, selector);
			await page.user.click(el);
		};
		await click('[data-sidebar-group="pinned"] button');
		await waitFor(() =>
			assert.equal(document.querySelector('[data-sidebar-group="pinned"] [data-sidebar-unread]')?.textContent, "1"),
		);
		page.behavior.setMark(ids.workspace("star"), ReadAt.name, 12);
		page.behavior.setMark(ids.workspace("reply"), ReadAt.name, 12);
		await waitFor(() => {
			assert.equal(mark("reply"), undefined);
			assert.equal(document.querySelector('[data-sidebar-group="pinned"] [data-sidebar-unread]'), null);
		});
		await click('[data-sidebar-tab="projects"]');
		const badge = (id: string) =>
			document.querySelector(`[data-coding-row="${id}"]`)?.parentElement?.querySelector("[data-sidebar-unread]")
				?.textContent;
		await waitFor(() => assert.equal(badge("outer"), "3"));
		await click('[data-coding-fold="outer"]');
		await waitFor(() => assert.equal(badge("inner"), "3"));
		assert.equal(badge("outer"), undefined);
		await click('[data-coding-fold="inner"]');
		await waitFor(() =>
			assert.ok(
				document
					.querySelector('[data-coding-row="first"]')
					?.parentElement?.querySelector('[data-session-mark="unread"]'),
			),
		);
		// Collapse only the top level. Reopening it should preserve the deeper expansion.
		await click('[data-sidebar-action="collapse"]');
		await waitFor(() =>
			assert.equal(document.querySelector('[data-coding-fold="outer"]')?.getAttribute("aria-expanded"), "false"),
		);
		assert.equal(document.querySelector('[data-coding-fold="inner"]'), null);
		await click('[data-coding-fold="outer"]');
		await waitFor(() =>
			assert.equal(document.querySelector('[data-coding-fold="inner"]')?.getAttribute("aria-expanded"), "true"),
		);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
