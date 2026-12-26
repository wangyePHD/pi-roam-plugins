import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { Board } from "../plugin.ts";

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

function App() {
	return createElement(PageView, { current: true, page: usePageView() });
}
it("memory menu opens, changes scope, saves and closes", async () => {
	const pi = ids.workspace("pi"),
		id = ids.workspace("session");
	const calls: unknown[] = [];
	const page = await pageStandIns(
		{
			as: { person: ids.person("test"), name: "owner", owner: true },
			serve: [
				{
					serve: (host) =>
						host.serve(
							Board,
							({ session }) => ({
								run: async ({ json }) => {
									calls.push([session, JSON.parse(json)]);
									return { json: JSON.stringify({ items: [], enabled: true }) };
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			tree: {
				workspace: pi,
				name: "Root",
				kind: ids.kind("pi.things.pi"),
				children: [
					{
						workspace: id,
						name: "看一下小米的股价",
						kind: SessionWorkspace.name,
						facts: {
							attention: "none",
							touchedAt: ids.epochMs(2),
							summary: { main: ROOT_MAIN, run: "idle", busy: 0, answeredAt: 2 },
						},
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "wangye.memory", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(createElement(App));
		const click = async () => {
			await page.user.pointer({
				keys: "[MouseRight]",
				target: await page.screen.findByRole("link", { name: "看一下小米的股价" }),
			});
			await page.user.click(await page.screen.findByRole("menuitem", { name: "Manage memories" }));
		};
		await click();
		const { screen, user } = page;
		const button = async (name: string) => user.click(await screen.findByRole("button", { name }));
		await screen.findByRole("dialog", { name: "记忆管理" });
		await screen.findByText(/暂无记忆/);
		await button("项目");
		await screen.findByText(/暂无记忆/);
		await button("＋ 新增");
		await user.type(await screen.findByRole("textbox", { name: "新增 · 项目记忆" }), "  demo  ");
		await button("保存");
		await screen.findByText(/暂无记忆/);
		const list = (scope: string) => [id, { op: "list", scope, archived: false }];
		await waitFor(() => assert.equal(calls.length, 4));
		assert.deepEqual(calls, [
			list("session"),
			list("project"),
			[id, { op: "save", scope: "project", text: "demo" }],
			list("project"),
		]);
		await button("关闭");
		await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "记忆管理" }), null));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
