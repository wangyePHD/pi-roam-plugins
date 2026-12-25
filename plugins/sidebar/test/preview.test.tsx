import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentConversation, ReadAt, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { appearance, lists, projects } from "../plugin.ts";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
it("previews only after dwell in both views without navigating or updating ReadAt", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi"),
		id = ids.workspace("studio"),
		child = ids.workspace("session");
	let reads = 0;
	const fail = async (): Promise<never> => {
		throw new Error("unexpected write");
	};
	const page = await pageStandIns(
		{
			serve: [
				{
					session: sessionOf(child),
					serve: (host) =>
						host.serve(
							AgentConversation,
							() => ({
								view: () => constant({}),
								returned: () => constant([]),
								entries: async () => {
									reads++;
									return {
										items: [
											{
												id: 1,
												kind: "pi.assistant",
												model: [
													{
														role: "assistant",
														content: [
															{ type: "thinking", thinking: "private" },
															{ type: "text", text: "Ready to ship." },
														],
														model: "Model A",
														usage: { totalTokens: 512 },
														stopReason: "stop",
													},
												],
											},
										],
										more: false,
									};
								},
								image: fail,
								submit: fail,
								withdraw: fail,
								take: fail,
								abort: fail,
								compact: fail,
								cancelCompaction: fail,
							}),
							{ admit: () => constant(allow({ granted: ["read"] })) },
						),
				},
			],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: id,
						kind: Project.name,
						name: "Studio",
						marks: { [appearance.name]: "#9959D8:terminalIcon" },
						children: [
							{
								workspace: child,
								kind: SessionWorkspace.name,
								name: "Release notes",
								marks: { [ReadAt.name]: 1 },
								facts: {
									touchedAt: ids.epochMs(2),
									summary: { run: "idle", busy: 0, answeredAt: 2, main: ROOT_MAIN },
								},
							},
						],
					},
				],
			},
			selections: [
				...Object.entries(lists).map(([key, selection]) => ({
					selection,
					workspace: pi,
					rows: key === "inbox" ? [child] : [],
				})),
				{ selection: projects, workspace: pi, rows: [id] },
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const preview = () => document.querySelector<HTMLElement>("[data-session-preview]");
		const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
		const row = await page.screen.findByRole("link", { name: "Release notes" });
		const start = page.history.url;
		await page.user.hover(row);
		await wait(100);
		await page.user.unhover(row);
		await wait(410);
		assert.ok(!preview());
		assert.equal(reads, 0);
		await page.user.hover(row);
		await waitFor(() => assert.ok(preview()));
		await waitFor(() => assert.ok(preview()?.querySelector('[data-project-glyph="terminalIcon"]')));
		await waitFor(() => assert.ok(preview()?.textContent?.includes("Ready to ship.")));
		assert.ok(!preview()?.textContent?.includes("private"));
		await page.user.hover(preview()!);
		await wait(390);
		assert.ok(preview());
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => assert.ok(!preview()));
		await page.user.hover(row);
		await waitFor(() => assert.ok(preview()?.textContent?.includes("Ready to ship.")));
		assert.equal(reads, 1);
		await page.user.unhover(row);
		await waitFor(() => assert.ok(!preview()));
		assert.equal(page.history.url, start);
		await page.user.click(page.screen.getByRole("tab", { name: "Projects" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Show what is in Studio" }));
		const nested = await page.screen.findByRole("link", { name: "Release notes" });
		await page.user.hover(nested);
		await waitFor(() => assert.ok(preview()?.textContent?.includes("Release notes")));
		assert.ok(nested.parentElement?.querySelector('[data-session-mark="unread"]'));
		assert.ok(!page.log.calls.some((call) => JSON.stringify(call).includes(ReadAt.name)));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
