import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { Library } from "../plugin.ts";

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
it("无需会话，从侧栏查看全局及各项目，跨项目搜索、编辑、筛选", async () => {
	const pi = ids.workspace("pi");
	const calls: unknown[] = [];
	const records = ["偏好短回答", "支付接口使用蓝杉", "订单接口使用青松"].map((text, i) => ({
		text,
		scope: i ? "project" : "global",
		binding: ["", "aa1", "bb2"][i],
		archived: false,
		pinned: false,
		updated: Date.now(),
		id: String(i),
		revision: 1,
	}));
	const page = await pageStandIns(
		{
			as: { person: ids.person("test"), name: "owner", owner: true },
			serve: [
				{
					serve: (host) =>
						host.serve(
							Library,
							() => ({
								run: async ({ json }) => {
									const command = JSON.parse(json);
									calls.push(command);
									if (command.op === "update") Object.assign(records[Number(command.id)], command);
									return {
										json: JSON.stringify({
											records,
											groups: [
												{ name: "支付工程", binding: "aa1" },
												{ name: "订单工程", binding: "bb2" },
											],
											last: 0,
											state: "本机保存",
										}),
									};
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
				children: [],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "wangye.memory", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(createElement(App));
		const { screen, user } = page;
		const click = async (name: string | RegExp) => user.click(await screen.findByRole("button", { name }));
		const entry = await screen.findByRole("button", { name: "记忆中心" });
		assert.ok(entry.closest("[data-coding-rail-actions]"));
		assert.equal(entry.closest("[data-sidebar-bottom]"), null);
		assert.equal(screen.getAllByRole("button", { name: "记忆中心" }).length, 1);
		await click("记忆中心");
		const panel = await screen.findByRole("dialog", { name: "记忆中心" });
		assert.ok(panel.classList.contains("center"));
		assert.equal(panel.querySelector("style"), null);
		await screen.findByText("偏好短回答");
		assert.ok(panel.querySelector(".split aside"));
		assert.ok(panel.querySelector("select.mobile"));
		assert.deepEqual(calls, [{ op: "list" }]);
		await screen.findByText("记忆构成");
		await click("30 天");
		await screen.findByText("近 30 天更新 3 条");
		await click(/\d+\/\d+\/\d+ · 3 条/);
		await screen.findByText(/更新于/);
		await click("记忆总览");
		await click("查看项目 支付工程 的 1 条记忆");
		assert.equal(screen.queryByText("偏好短回答"), null);
		await screen.findByText("支付接口使用蓝杉");
		await click("记忆总览");
		await click("查看全局记忆 1 条");
		assert.equal(screen.queryByText("支付接口使用蓝杉"), null);
		await click(/^项目记忆/);
		assert.equal(screen.queryByText("偏好短回答"), null);
		await screen.findByText("支付接口使用蓝杉");
		await screen.findByText("订单接口使用青松");
		await user.type(await screen.findByRole("searchbox"), "蓝杉");
		assert.equal(screen.queryByText("订单接口使用青松"), null);
		await click(/^订单工程/);
		await click("更多操作");
		await click("编辑");
		const area = await screen.findByLabelText("记忆正文");
		await user.clear(area);
		await user.type(area, "订单服务已更新");
		await click("保存");
		await screen.findByText("订单服务已更新");
		await click("更多操作");
		await click("归档");
		await waitFor(() => assert.equal(screen.queryByText("订单服务已更新"), null));
		await user.selectOptions(await screen.findByLabelText("筛选记忆"), "archive");
		await screen.findByText("订单服务已更新");
		await click("关闭记忆中心");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
