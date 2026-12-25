import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, invalid, sessionOf } from "@earendil-works/pi-roam/v1";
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
it("quick send targets the right worker, preserves IME, retries, and queues without navigation", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi"),
		id = ids.workspace("studio"),
		child = ids.workspace("session");
	const sent: { text: string; id: string; mode: string; conversation: string }[] = [];
	let refuse = true;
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
							({ conversation }) => ({
								view: () => constant(null),
								returned: () => constant([]),
								entries: fail,
								submit: async ({ parts, requestId, whenBusy }) => {
									sent.push({ text: parts.join(""), id: requestId, mode: whenBusy, conversation });
									if (refuse) throw invalid("args", "refused");
									return null;
								},
								image: fail,
								withdraw: fail,
								take: fail,
								abort: fail,
								compact: fail,
								cancelCompaction: fail,
							}),
							{ admit: () => constant(allow({ granted: ["read", "send"] })) },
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
									summary: { run: "busy", busy: 1, answeredAt: 2, main: ROOT_MAIN },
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
		page.render(
			<>
				<App />
				<textarea aria-label="Existing draft" defaultValue="Keep this" />
			</>,
		);
		const start = page.history.url;
		const original = (await page.screen.findByLabelText("Existing draft")) as HTMLTextAreaElement;
		original.scrollTop = 28;
		const panel = () => document.querySelector("[data-quick-panel]");
		const open = async () => {
			const row = await page.screen.findByRole("link", { name: "Release notes" });
			await page.user.hover(row);
			await page.user.click(await page.screen.findByRole("button", { name: "Quick message" }));
			return (await page.screen.findByRole("textbox", { name: "Write a message…" })) as HTMLTextAreaElement;
		};
		const input = await open();
		await waitFor(() => assert.ok(panel()?.textContent?.includes("Studio")));
		assert.ok(panel()?.textContent?.includes("Release notes"));
		assert.ok(panel()?.textContent?.includes("Queued after"));
		await waitFor(() => assert.ok(document.activeElement === input));
		await page.user.keyboard("Hello{Shift>}{Enter}{/Shift}world");
		assert.equal(input.value, "Hello\nworld");
		fireEvent.compositionStart(input);
		fireEvent.keyDown(input, { key: "Enter", isComposing: true });
		fireEvent.compositionEnd(input);
		fireEvent.keyDown(input, { key: "Enter" });
		assert.equal(sent.length, 0);
		await new Promise((r) => setTimeout(r, 100));
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.ok(panel()?.textContent?.includes("Could not send")));
		assert.equal(input.value, "Hello\nworld");
		assert.equal(sent.length, 1);
		refuse = false;
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.ok(!panel()));
		assert.equal(sent.length, 2);
		assert.deepEqual(sent[1], sent[0]);
		assert.equal(sent[0]?.mode, "followUp");
		assert.equal(sent[0]?.text, "Hello\nworld");
		assert.equal(sent[0]?.conversation, ROOT_MAIN);
		assert.equal(page.history.url, start);
		assert.equal(original.value, "Keep this");
		assert.equal(original.scrollTop, 28);
		page.behavior.setFacts(child, {
			touchedAt: ids.epochMs(3),
			summary: { run: "idle", busy: 0, answeredAt: 2, main: ROOT_MAIN },
		});
		await page.user.click(page.screen.getByRole("tab", { name: "Projects" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Show what is in Studio" }));
		const next = await open();
		assert.equal(next.value, "");
		await waitFor(() => assert.ok(document.activeElement === next));
		await page.user.keyboard("Draft");
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!panel()));
		assert.equal(sent.length, 2);
		await page.user.hover(await page.screen.findByRole("link", { name: "Studio" }));
		const reopened = await open();
		assert.equal(reopened.value, "Draft");
		await waitFor(() => assert.ok(panel()?.textContent?.includes("Studio")));
		assert.ok(!panel()?.textContent?.includes("Queued after"));
		await page.user.click(await page.screen.findByRole("button", { name: "Send" }));
		await waitFor(() => assert.ok(!panel()));
		assert.equal(sent[2]?.text, "Draft");
		assert.notEqual(sent[2]?.id, sent[1]?.id);
		assert.equal(page.history.url, start);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
