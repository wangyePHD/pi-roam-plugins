import assert from "node:assert/strict";
import { it } from "node:test";
import { constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentKind,
	type ConversationInfo,
	ROOT_MAIN,
	type RunState,
	SessionWorkspace,
	type SubagentRow,
} from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { OpenConversationProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { AgentCanvas } from "../canvas.tsx";
import { compareConversation, layoutAgents } from "../layout.ts";
import { formatElapsed, statusKey } from "../nodes.tsx";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.session("session");

function choice(model: string, provider = "studio"): ModelChoice {
	return { provider, model, thinking: "off" } as ModelChoice;
}

it("formats elapsed time, maps every run state, and lays columns out stably", () => {
	assert.equal(formatElapsed(0), "0s");
	assert.equal(formatElapsed(45000), "45s");
	assert.equal(formatElapsed(278000), "4m 38s");
	assert.equal(formatElapsed(4320000), "1h 12m");
	const busy = (step?: "thinking" | "tools" | "compacting" | "working"): RunState => {
		if (step === undefined) return { kind: "busy" };
		return {
			kind: "busy",
			work: {
				startedAt: ids.epochMs(0),
				rounds: 1,
				step: step === "tools" ? { kind: "tools", names: [] } : { kind: step },
			},
		};
	};
	assert.equal(statusKey(busy("thinking"), 1), "thinking");
	assert.equal(statusKey(busy("tools"), 1), "tools");
	assert.equal(statusKey(busy("compacting"), 1), "compacting");
	assert.equal(statusKey(busy("working"), 1), "working");
	assert.equal(statusKey(busy(), 1), "working");
	assert.equal(statusKey({ kind: "failed", reason: "x" }, 1), "failed");
	assert.equal(statusKey({ kind: "stopped" }, 1), "stopped");
	assert.equal(statusKey({ kind: "idle" }, 10), "completed");
	assert.equal(statusKey({ kind: "idle" }, 0), "idle");
	assert.equal(statusKey(undefined, 0), "unknown");
	assert.deepEqual(["10", "2", "1", "7"].toSorted(compareConversation), ["1", "2", "7", "10"]);
	const layout = layoutAgents(["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14"]);
	assert.equal(layout.subs.length, 13);
	assert.equal(layout.subs[0]?.column, 0);
	assert.equal(layout.subs[7]?.column, 0);
	assert.equal(layout.subs[8]?.column, 1);
	assert.equal(layout.subs[12]?.column, 1);
	assert.equal(layout.byId.get("main")?.y, layout.main.y);
	assert.ok(layout.width > layout.main.x + layout.main.width);
	assert.ok(layout.subs.every((box) => box.x >= layout.main.x + layout.main.width));
});

it("renders live subagent states, updates without moving layout, folds archived agents and opens conversations", async () => {
	localStorage.clear();
	const start = ids.epochMs(Date.now() - 12000);
	const mainLocation = { machine: "m1", folder: "/work" } as Location;
	const otherLocation = { machine: "m2", folder: "/project" } as Location;
	const main: ConversationInfo = {
		conversation: ROOT_MAIN,
		name: "Main",
		model: choice("gpt-5"),
		location: mainLocation,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "busy", work: { startedAt: start, rounds: 2, step: { kind: "thinking" } } },
	};
	const base = (conversation: string, name: string, model: string): SubagentRow => ({
		conversation: conversation as ConversationKey,
		name,
		model: choice(model),
		location: null,
		run: { kind: "idle" },
		lastActivityAt: ids.epochMs(100),
		forked: false,
	});
	const rows: SubagentRow[] = [
		{
			...base("2", "Reviewer", "claude-sonnet-4"),
			run: { kind: "busy", work: { startedAt: start, rounds: 1, step: { kind: "thinking" } } },
		},
		{
			...base("3", "Editor", "gemini-3-pro"),
			forked: true,
			location: otherLocation,
			run: { kind: "busy", work: { startedAt: start, rounds: 2, step: { kind: "tools", names: ["edit", "read"] } } },
		},
		{
			...base("4", "Compactor", "deepseek-r1"),
			run: { kind: "busy", work: { startedAt: start, rounds: 1, step: { kind: "compacting" } } },
		},
		{
			...base("5", "Worker", "mistral-large"),
			run: { kind: "busy", work: { startedAt: start, rounds: 1, step: { kind: "working" } } },
		},
		{
			...base("6", "Broken", "claude-opus-4"),
			lastActivityAt: ids.epochMs(0),
			run: { kind: "failed", reason: "boom", detail: "exit 1" },
		},
		{
			...base("7", "Halted", "gpt-5"),
			run: { kind: "stopped", reason: "cancelled" },
		},
		{ ...base("8", "Done", "claude-haiku-4"), run: { kind: "idle" }, lastActivityAt: ids.epochMs(100) },
		{ ...base("9", "Fresh", "minimax-m2"), run: { kind: "idle" }, lastActivityAt: ids.epochMs(0) },
	];
	const archivedRows: SubagentRow[] = [
		base("11", "Old one", "gpt-5"),
		{ ...base("12", "Old two", "claude-sonnet-4"), run: { kind: "failed", reason: "old" } },
	];
	const settings = [
		{ conversation: ROOT_MAIN, model: choice("claude-sonnet-4"), location: mainLocation },
		{ conversation: "3" as ConversationKey, model: null, location: otherLocation },
	];
	const subs = standInValue({ rows, moreAfter: false });
	const archived = standInValue({ rows: archivedRows, moreAfter: false });
	const conversations = standInValue({ rows: [main], moreAfter: false });
	const model = standInValue(choice("gpt-5"));
	const location = standInValue<Location | null>(mainLocation);
	const never = async (): Promise<never> => {
		throw Error("unexpected write");
	};
	const page = await pageStandIns(
		{
			serve: [
				standIn(AgentKind, ({ self }) => ({
					conversations: conversations.watch(self),
					subagents: subs.watch(self),
					archivedSubagents: archived.watch(self),
					settings: constant({ rows: settings, moreAfter: false }),
					main: constant(ROOT_MAIN),
					model: model.watch(self),
					location: location.watch(self),
					setModel: never,
					setMain: never,
					moveLocation: never,
					setCompaction: never,
					setTools: never,
					addAgent: never,
					archiveAgent: never,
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
						name: "Canvas states",
						things: [{ thing: ids.thing("agent"), kind: AgentKind.name, name: "Agent", ticks: ["read"] }],
						facts: {
							attention: "working",
							touchedAt: ids.epochMs(1),
							summary: { run: "busy", busy: 4, answeredAt: 0, main: ROOT_MAIN },
						},
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "layout"],
			facets: [{ name: "tswy.agent-canvas", facet: web }],
			address: `/w/${pi}/${session}`,
			sizes: [
				{ selector: "[data-agent-canvas]", width: 900, height: 700 },
				{ selector: "[data-agent-canvas-viewport]", width: 900, height: 600 },
			],
		},
		ctx,
	);
	try {
		const opened: string[] = [];
		page.render(
			<OpenConversationProvider value={(key) => opened.push(key)}>
				<AgentCanvas session={session} />
			</OpenConversationProvider>,
		);
		const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
		const node = (id: string) => get<HTMLButtonElement>(`[data-agent-node="${id}"]`);
		await waitFor(() => assert.ok(node("main")));
		await waitFor(() => assert.equal(document.querySelectorAll("[data-agent-kind='subagent']").length, 8));
		assert.equal(get("[data-agent-stacked]"), null, "a wide viewport uses the canvas");
		assert.equal(node("main")?.dataset.status, "thinking");
		assert.ok(node("main")?.querySelector("[data-model-mark='claude']"), "the settings model overrides the fallback");
		assert.ok(
			node("main")
				?.querySelector("[data-agent-elapsed]")
				?.textContent?.match(/^\d+s$|^\d+m/),
		);
		assert.match(node("main")?.getAttribute("title") ?? "", /Model: studio\/claude-sonnet-4/);

		const expected: Record<string, string> = {
			"2": "thinking",
			"3": "tools",
			"4": "compacting",
			"5": "working",
			"6": "failed",
			"7": "stopped",
			"8": "completed",
			"9": "idle",
		};
		for (const [id, status] of Object.entries(expected)) {
			assert.equal(node(id)?.dataset.status, status, `node ${id}`);
		}
		assert.equal(node("3")?.querySelector("[data-agent-detail]")?.textContent, "edit, read");
		assert.ok(node("3")?.querySelector("[data-agent-fork]"));
		assert.equal(node("3")?.querySelector("[data-agent-location]")?.textContent, "m2 · /project");
		assert.equal(node("2")?.querySelector("[data-agent-location]"), null);
		assert.equal(node("6")?.querySelector("[data-agent-detail]")?.textContent, "boom");
		assert.match(node("6")?.getAttribute("title") ?? "", /Detail: exit 1/);
		assert.equal(node("7")?.querySelector("[data-agent-detail]")?.textContent, "cancelled");
		assert.equal(node("6")?.querySelector("[data-agent-elapsed]"), null);
		assert.equal(node("8")?.querySelector("[data-agent-elapsed]"), null);
		assert.equal(get("[data-agent-count='working']")?.dataset.count, "4");
		assert.equal(get("[data-agent-count='done']")?.dataset.count, "1");
		assert.equal(get("[data-agent-count='failed']")?.dataset.count, "1");
		assert.equal(get("[data-agent-count='stopped']")?.dataset.count, "1");
		assert.equal(node("11"), null, "archived agents are not drawn in the canvas");

		// Archived: hidden behind its fold; opening it lists the rows and none become canvas nodes.
		const toggle = get<HTMLButtonElement>("[data-agent-archived-toggle]");
		assert.ok(toggle);
		assert.equal(get("[data-agent-archived-list]"), null);
		await page.user.click(toggle);
		await waitFor(() => assert.equal(document.querySelectorAll("[data-agent-archived-row]").length, 2));
		assert.equal(get("[data-agent-node='11']"), null);
		assert.equal(get("[data-agent-count='working']")?.dataset.count, "4");

		// Status updates never reorder or move the layout.
		const before3 = node("3")?.style.transform;
		const before4 = node("4")?.style.transform;
		assert.ok(before3 && before4);
		subs.set({
			rows: rows.map((row) =>
				row.conversation === "2"
					? {
							...row,
							run: {
								kind: "busy" as const,
								work: { startedAt: start, rounds: 1, step: { kind: "tools" as const, names: ["bash"] } },
							},
						}
					: row,
			),
			moreAfter: false,
		});
		await waitFor(() => assert.equal(node("2")?.dataset.status, "tools"));
		assert.equal(node("2")?.querySelector("[data-agent-detail]")?.textContent, "bash");
		assert.equal(node("3")?.style.transform, before3);
		assert.equal(node("4")?.style.transform, before4);
		// A new subagent joins after the existing ones; existing subagent positions stay put.
		subs.set({
			rows: [...rows, { ...base("10", "Newcomer", "gpt-5"), lastActivityAt: ids.epochMs(200) }],
			moreAfter: false,
		});
		await waitFor(() => assert.ok(node("10")));
		assert.equal(node("3")?.style.transform, before3);
		assert.equal(node("4")?.style.transform, before4);
		assert.equal(get("[data-agent-count='done']")?.dataset.count, "2");

		archived.set({ rows: [], moreAfter: false });
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(get("[data-agent-archived-toggle]"), null);

		// Clicking a subagent node selects it and opens its conversation through the host's opener.
		await page.user.click(node("3")!);
		assert.deepEqual(opened, ["3"]);
		assert.equal(node("3")?.dataset.selected, "true");
		assert.match(get("[data-agent-canvas]")?.textContent ?? "", /Editor selected/);
		await page.user.click(node("main")!);
		assert.deepEqual(opened, ["3"]);
		assert.equal(node("main")?.dataset.selected, "true");
		assert.match(get("[data-agent-canvas]")?.textContent ?? "", /Main selected/);

		// Zoom controls: zoom in, reset to 100%, zoom out, fit.
		await waitFor(() => assert.ok(get("[data-agent-zoom-label]")));
		const zoomText = () => get("[data-agent-zoom-label]")?.textContent ?? "";
		const fitText = zoomText();
		assert.match(fitText, /^\d+%$/);
		await page.user.click(get<HTMLButtonElement>("[data-agent-zoom-in]")!);
		await waitFor(() => assert.notEqual(zoomText(), fitText));
		await page.user.click(get<HTMLButtonElement>("[data-agent-zoom-label]")!);
		await waitFor(() => assert.equal(zoomText(), "100%"));
		await page.user.click(get<HTMLButtonElement>("[data-agent-zoom-out]")!);
		await waitFor(() => assert.notEqual(zoomText(), "100%"));
		await page.user.click(get<HTMLButtonElement>("[data-agent-fit]")!);
		await waitFor(() => assert.equal(zoomText(), fitText));
		await page.user.click(get<HTMLButtonElement>("[data-agent-auto-layout]")!);
		await waitFor(() => assert.equal(zoomText(), fitText));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("falls back to the native sheet and transcript when the host has no conversation opener", async () => {
	localStorage.clear();
	const main: ConversationInfo = {
		conversation: ROOT_MAIN,
		name: "Main",
		model: choice("gpt-5"),
		location: null,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "idle" },
	};
	const child: SubagentRow = {
		conversation: "2" as ConversationKey,
		name: "Sheet child",
		model: choice("gpt-5"),
		location: null,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "idle" },
		forked: false,
	};
	const page = await pageStandIns(
		{
			serve: [
				standIn(AgentKind, ({ self }) => ({
					conversations: constant({ rows: [main], moreAfter: false }),
					subagents: standInValue({ rows: [child], moreAfter: false }).watch(self),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					settings: constant({ rows: [], moreAfter: false }),
					main: constant(ROOT_MAIN),
					model: constant(choice("gpt-5")),
					location: constant(null),
					setModel: async () => null,
					setMain: async () => null,
					moveLocation: async () => null,
					setCompaction: async () => null,
					setTools: async () => null,
					addAgent: async () => null,
					archiveAgent: async () => null,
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
						name: "Canvas fallback",
						things: [{ thing: ids.thing("agent"), kind: AgentKind.name, name: "Agent", ticks: ["read"] }],
						facts: {
							touchedAt: ids.epochMs(1),
							summary: { run: "idle", busy: 0, answeredAt: 0, main: ROOT_MAIN },
						},
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "layout"],
			facets: [{ name: "tswy.agent-canvas", facet: web }],
			address: `/w/${pi}/${session}`,
			sizes: [
				{ selector: "[data-agent-canvas]", width: 900, height: 700 },
				{ selector: "[data-agent-canvas-viewport]", width: 900, height: 600 },
			],
		},
		ctx,
	);
	try {
		page.render(<AgentCanvas session={session} />);
		await waitFor(() => assert.ok(document.querySelector('[data-agent-node="2"]')));
		await page.user.click(document.querySelector<HTMLButtonElement>('[data-agent-node="2"]')!);
		await waitFor(() => assert.ok(document.querySelector('[role="dialog"]')));
		assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes("Sheet child"));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(document.querySelector('[role="dialog"]'), null));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("shows an unavailable state without invented nodes when the session's agent cannot be read", async () => {
	localStorage.clear();
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Studio",
				children: [
					{
						workspace: session,
						kind: SessionWorkspace.name,
						name: "Canvas unavailable",
						facts: { touchedAt: ids.epochMs(1) },
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "layout"],
			facets: [{ name: "tswy.agent-canvas", facet: web }],
			address: `/w/${pi}/${session}`,
			sizes: [{ selector: "[data-agent-canvas]", width: 900, height: 700 }],
		},
		ctx,
	);
	try {
		page.render(<AgentCanvas session={session} />);
		await waitFor(() => assert.ok(document.querySelector('[data-agent-error="unavailable"]')));
		assert.equal(document.querySelectorAll("[data-agent-node]").length, 0);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("uses a vertical list for a narrow canvas with touch-sized nodes and no zoom toolbar", async () => {
	localStorage.clear();
	const main: ConversationInfo = {
		conversation: ROOT_MAIN,
		name: "Main",
		model: choice("gpt-5"),
		location: null,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "idle" },
	};
	const child: SubagentRow = {
		conversation: "2" as ConversationKey,
		name: "Narrow child",
		model: choice("gpt-5"),
		location: null,
		lastActivityAt: ids.epochMs(1),
		run: { kind: "idle" },
		forked: false,
	};
	const page = await pageStandIns(
		{
			serve: [
				standIn(AgentKind, ({ self }) => ({
					conversations: constant({ rows: [main], moreAfter: false }),
					subagents: standInValue({ rows: [child], moreAfter: false }).watch(self),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					settings: constant({ rows: [], moreAfter: false }),
					main: constant(ROOT_MAIN),
					model: constant(choice("gpt-5")),
					location: constant(null),
					setModel: async () => null,
					setMain: async () => null,
					moveLocation: async () => null,
					setCompaction: async () => null,
					setTools: async () => null,
					addAgent: async () => null,
					archiveAgent: async () => null,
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
						name: "Canvas narrow",
						things: [{ thing: ids.thing("agent"), kind: AgentKind.name, name: "Agent", ticks: ["read"] }],
						facts: {
							touchedAt: ids.epochMs(1),
							summary: { run: "idle", busy: 0, answeredAt: 0, main: ROOT_MAIN },
						},
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "layout"],
			facets: [{ name: "tswy.agent-canvas", facet: web }],
			address: `/w/${pi}/${session}`,
			sizes: [{ selector: "[data-agent-canvas]", width: 360, height: 640 }],
		},
		ctx,
	);
	try {
		page.render(<AgentCanvas session={session} />);
		await waitFor(() => assert.ok(document.querySelector("[data-agent-stacked]")));
		assert.ok(document.querySelector("[data-agent-stack]"));
		assert.equal(document.querySelectorAll("[data-agent-node][data-stacked]").length, 2);
		assert.equal(document.querySelector("[data-agent-zoom-in]"), null);
		assert.equal(document.querySelector("[data-agent-zoom-label]"), null);
		assert.equal(document.querySelector<HTMLElement>("[data-agent-node='2']")?.dataset.status, "completed");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
