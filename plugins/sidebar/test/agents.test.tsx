import assert from "node:assert/strict";
import { it } from "node:test";
import { constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentKind,
	type ConversationInfo,
	ROOT_MAIN,
	SessionWorkspace,
	type SubagentRow,
} from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { lists } from "../plugin.ts";
import { elapsed } from "../runtime-clock.tsx";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
it("formats worker durations", () => {
	assert.deepEqual(
		[-1, 45000, 204000, 4320000].map((t) => elapsed(t)),
		["0s", "45s", "3m 24s", "1h 12m"],
	);
});
it("uses live agent registry, native run timestamps, stored folds and model changes", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi"),
		session = ids.workspace("session");
	const choice = (model: string) => ({ provider: "studio", model, thinking: "off" }) as ModelChoice;
	const start = ids.epochMs(Date.now() - 204000);
	const main: ConversationInfo = {
		conversation: ROOT_MAIN,
		name: "Main",
		model: choice("claude-sonnet-4"),
		location: null,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "busy", work: { startedAt: start, rounds: 1, step: { kind: "thinking" } } },
	};
	const helpers: SubagentRow[] = ["Review", "Tests", "Docs"].map((name, i) => ({
		...main,
		name,
		forked: false,
		conversation: String(i + 2) as ConversationKey,
		model: choice(["gpt-5", "gemini-3-pro", "deepseek-r1"][i]!),
		run: i === 0 ? main.run : i === 1 ? { kind: "idle" } : { kind: "failed", reason: "Error" },
	}));
	const subs = standInValue({ rows: helpers, moreAfter: false });
	const conv = standInValue({ rows: [main], moreAfter: false });
	const model = standInValue(choice("claude-sonnet-4"));
	const fail = async (): Promise<never> => {
		throw Error("unexpected write");
	};
	const page = await pageStandIns(
		{
			serve: [
				standIn(AgentKind, ({ self }) => ({
					conversations: conv.watch(self),
					subagents: subs.watch(self),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					settings: constant({ rows: [], moreAfter: false }),
					main: constant(ROOT_MAIN),
					model: model.watch(self),
					location: constant(null),
					setModel: fail,
					setMain: fail,
					moveLocation: fail,
					setCompaction: fail,
					setTools: fail,
					addAgent: fail,
					archiveAgent: fail,
				})),
			],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Studio",
				children: [
					{
						workspace: session,
						kind: SessionWorkspace.name,
						name: "Release notes",
						things: [{ thing: ids.thing("agent"), kind: AgentKind.name, name: "Agent", ticks: ["read"] }],
						facts: {
							attention: "working",
							touchedAt: ids.epochMs(1),
							summary: { run: "busy", busy: 2, answeredAt: 0, main: ROOT_MAIN },
						},
					},
				],
			},
			selections: Object.entries(lists).map(([k, selection]) => ({
				selection,
				workspace: pi,
				rows: k === "working" ? [session] : [],
			})),
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const get = (q: string) => document.querySelector<HTMLElement>(q);
		const fold = () => get("[data-agent-fold]");
		await waitFor(() => assert.ok(fold()));
		assert.equal(fold()?.getAttribute("aria-expanded"), "false");
		assert.ok(!get("[data-subagent]"));
		assert.equal(get("[data-model-logo=claude]")?.title, "claude-sonnet-4");
		await page.user.click(fold()!);
		await waitFor(() => assert.equal(document.querySelectorAll("[data-run-start]").length, 2));
		assert.match(get("[data-run-start]")!.textContent!, /^3m /);
		assert.equal(get("[data-run-start]")?.dataset.runStart, String(start));
		assert.ok(get("[data-run=runFailed]"));
		assert.ok(get("[data-run=completed]"));
		await page.user.click(page.screen.getByRole("tab", { name: "Projects" }));
		await waitFor(() => assert.ok(get("[data-coding-status] [data-run-start]")));
		await page.user.click(page.screen.getByRole("tab", { name: "Sessions" }));
		await waitFor(() => assert.equal(fold()?.getAttribute("aria-expanded"), "true"));
		model.set(choice("gemini-3-pro"));
		await waitFor(() => assert.ok(get("[data-sidebar-session] [data-model-logo=gemini]")));
		subs.set({ moreAfter: false, rows: helpers.map((r) => ({ ...r, run: { kind: "idle" as const } })) });
		conv.set({ moreAfter: false, rows: [{ ...main, run: { kind: "idle" } }] });
		await waitFor(() => assert.ok(!get("[data-run-start]")));
		await page.user.click(get('[data-subagent="2"]')!);
		await waitFor(() => assert.ok(get('[role="dialog"]')));
		assert.ok(get('[role="dialog"]')?.textContent?.includes("Review"));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!get('[role="dialog"]')));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
