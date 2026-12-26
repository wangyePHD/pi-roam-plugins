import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { Dashboard } from "../plugin.ts";

const hooks = registerHooks({
	load(url, ctx, next) {
		if (url.endsWith(".module.css")) {
			const css = readFileSync(new URL(url), "utf8");
			const keys = [...css.matchAll(/\.([a-zA-Z]+)\b/g)].map((x) => [x[1], x[1]]);
			return {
				shortCircuit: true,
				format: "module",
				source: `export default ${JSON.stringify(Object.fromEntries(keys))}`,
			};
		}
		if (!url.endsWith(".tsx")) return next(url, ctx);
		return {
			shortCircuit: true,
			format: "module",
			source: transformSync(readFileSync(new URL(url), "utf8"), { loader: "tsx", jsx: "automatic", format: "esm" })
				.code,
		};
	},
});
const { default: web } = await import("../web.tsx");
hooks.deregister();

import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

function App() {
	return createElement(PageView, { current: true, page: usePageView() });
}
it("看板自动在右侧打开，后续版本复用", { timeout: 20000 }, async () => {
	const session = ids.session("s1");
	let version = 0;
	const seen: number[] = [];
	const unused = async () => {
		throw Error("unexpected");
	};
	const page = await pageStandIns(
		{
			as: { person: ids.person("test"), name: "owner", owner: true },
			tree: {
				workspace: ids.workspace("pi"),
				name: "Root",
				kind: ids.kind("pi.things.pi"),
				children: [
					{
						workspace: session,
						name: "Test",
						kind: SessionWorkspace.name,
						things: [
							{
								thing: ids.thing("agent", AgentKind),
								kind: AgentKind.name,
								name: "Test",
								ticks: ["read", "send"],
							},
						],
					},
				],
			},
			workspaceKinds: [SessionWorkspace],
			kinds: [AgentKind],
			serve: [
				standIn(AgentKind, () => ({
					conversations: constant({ rows: [], moreAfter: false }),
					model: constant(null),
					location: constant(null),
					settings: constant({ rows: [], moreAfter: false }),
					main: constant(null),
					subagents: constant({ rows: [], moreAfter: false }),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					setModel: unused,
					moveLocation: unused,
					setCompaction: unused,
					setMain: unused,
					addAgent: unused,
					setTools: unused,
					archiveAgent: unused,
				})),
				{
					serve: (host) =>
						host.serve(
							Dashboard,
							() => ({
								run: async ({ json }) => {
									const active = version ? "a" : "";
									const updated = version ? Date.now() : 0;
									const status = { version, active, updated };
									if (JSON.parse(json).op === "status") {
										seen.push(version);
										return { json: JSON.stringify(status) };
									}
									return {
										json: JSON.stringify({
											...status,
											boards: [
												{
													id: "a",
													title: "测试",
													revision: version,
													updated,
													blocks: [{ kind: "text", title: "结果", text: `实验${version}` }],
												},
											],
										}),
									};
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["layout", "things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "wangye.research", facet: web }],
			address: "/w/pi?app=pi.coding.app",
		},
		ctx,
	);
	try {
		page.render(createElement(App));
		await page.user.click(await page.screen.findByText("Test"));
		const groups = () => document.querySelectorAll("[data-coding-area] [data-pane-group]");
		await waitFor(() => assert.ok(seen.filter((v) => v === 0).length >= 2), { timeout: 4500 });
		assert.equal(groups().length, 1);
		assert.ok(groups()[0]?.querySelector('[data-pane-tab="transcript"]'));
		version = 1;
		const first = await page.screen.findByText("实验1", {}, { timeout: 4500 });
		const right = first.closest("[data-pane-group]");
		assert.ok(right);
		function checkSplit() {
			const panes = groups();
			assert.equal(panes.length, 2);
			assert.ok(panes[0]?.querySelector('[data-pane-tab="transcript"]'));
			assert.ok(panes[0]?.hasAttribute("data-focused"));
			assert.ok(panes[1] === right);
			assert.ok(right?.closest('[data-direction="row"]')?.contains(panes[0] ?? null));
			assert.equal(right?.querySelectorAll("[data-pane-tab]").length, 1);
		}
		checkSplit();
		version = 2;
		const next = await page.screen.findByText("实验2", {}, { timeout: 4500 });
		await waitFor(() => assert.ok(seen.filter((v) => v === 2).length >= 3), { timeout: 4500 });
		assert.ok(right.contains(next));
		checkSplit();
		// Only the six absent built-in services are expected in this in-memory host.
		const expected = new Set(
			[
				"pi.commands.pi-keys",
				"pi.things.request-inbox",
				"pi.sessions.conversation-choice",
				"pi.providers.session-models",
				"pi.sessions.presence",
				"pi.things.session-elevations",
			].map((name) => `ChordError: ${name} is not served here`),
		);
		assert.deepEqual(
			page.errors.filter(
				(entry) => !(entry && typeof entry === "object" && "error" in entry && expected.has(String(entry.error))),
			),
			[],
		);
	} finally {
		await page.close(ctx);
	}
});
