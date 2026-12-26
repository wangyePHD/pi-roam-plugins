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
it("V3 sync, project links, opt-in extraction and local saves", async () => {
	const pi = ids.workspace("pi"),
		id = ids.workspace("session");
	const calls: unknown[] = [];
	const sync = { state: "就绪", last: 0, project: "", smart: false, inProject: true };
	const page = await pageStandIns(
		{
			as: { person: ids.person("test"), name: "owner", owner: true },
			serve: [
				{
					serve: (host) =>
						host.serve(
							Board,
							() => ({
								run: async ({ json }) => {
									const command = JSON.parse(json);
									if (command.op !== "list") calls.push(command);
									if (command.op === "link") sync.project = command.text;
									if (command.op === "settings") sync.smart = command.smart;
									return { json: JSON.stringify({ items: [], enabled: true, sync }) };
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
		await button("立即同步");
		await button("同步与提取设置");
		await screen.findByText(/另发给当前模型/);
		await user.click(await screen.findByRole("checkbox", { name: "智能提取" }));
		const input = () => screen.findByRole("textbox", { name: "项目标识" });
		await user.type(await input(), "A!");
		assert.ok((await screen.findByRole("button", { name: "关联项目" })).hasAttribute("disabled"));
		await user.clear(await input());
		await user.type(await input(), "one-1");
		await button("关联项目");
		await screen.findByText("项目：one-1");
		await user.clear(await input());
		await user.type(await input(), "two");
		await button("更换标识");
		assert.equal(calls.length, 3);
		await button("确认更换");
		await screen.findByText("项目：two");
		for (const name of ["会话", "项目"]) {
			await button(name);
			await screen.findByText(/暂无记忆/);
			await button("＋ 新增");
			await user.type(await screen.findByRole("textbox", { name: `新增 · ${name}记忆` }), "demo");
			if (name === "项目") await user.click(await screen.findByRole("checkbox", { name: "仅保留在本地" }));
			await button("保存");
			await screen.findByText(/暂无记忆/);
		}
		assert.deepEqual(calls, [
			{ op: "sync" },
			{ op: "settings", smart: true },
			{ op: "link", text: "one-1" },
			{ op: "link", text: "two" },
			...["session", "project"].map((scope) => ({ op: "save", scope, text: "demo", localOnly: true })),
		]);
		await button("关闭");
		await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "记忆管理" }), null));
		Object.assign(sync, { inProject: false, project: "", smart: false });
		await click();
		await screen.findByText("不在项目中");
		assert.equal(screen.queryByRole("button", { name: "项目" }), null);
		assert.equal(screen.queryByRole("button", { name: "同步与提取设置" }), null);
		await button("关闭");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
