import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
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
it("记忆洞察：预算、召回反馈、双版本替代、同项目关联和科研经验", async () => {
	const pi = ids.workspace("pi");
	let mode = "balanced",
		yes = 0,
		replaced = false,
		linked = false;
	const calls: unknown[] = [];
	const records = ["偏好短回答", "支付接口使用蓝杉", "订单接口使用青松", "支付接口使用白杉", "旧支付服务"].map(
		(text, i) => ({
			text,
			scope: i ? "project" : "global",
			binding: ["", "aa1", "bb2", "aa1", "aa1"][i],
			archived: i === 4,
			pinned: false,
			updated: Date.now(),
			id: String(i),
			revision: i + 1,
		}),
	);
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
									if (command.mode) mode = command.mode;
									if (command.action === "yes") yes++;
									if (command.action === "replace") replaced = true;
									if (command.action === "restore") replaced = false;
									if (command.action === "relate") linked = true;
									if (command.action === "unlink") linked = false;
									return {
										json: JSON.stringify({
											records,
											mode,
											quality: {
												1: {
													yes,
													no: 0,
													related: linked ? ["3"] : [],
													replacedBy: replaced ? "3" : undefined,
												},
											},
											conflicts: replaced ? [] : [{ a: "1", b: "3", reason: "接口配置冲突" }],
											traces: [
												{
													at: Date.now(),
													ms: 5,
													estimated: 60,
													count: 1,
													ids: ["1"],
													reasons: ["匹配项目"],
												},
												{ at: Date.now(), ms: 2, estimated: 0, count: 0, ids: [], reasons: ["没有命中"] },
											],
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
		const ui = within(await screen.findByRole("region", { name: "记忆洞察" }));
		const press = async (name: string | RegExp) => user.click(await ui.findByRole("button", { name }));
		await press(/^记忆洞察/);
		await ui.findByText("召回原因：匹配项目");
		await press("精简");
		await ui.findByText(/每次最多 2 条 · 预算约 120 tokens/);
		await press("有用 0");
		await ui.findByRole("button", { name: "有用 1" });
		await press("下一页");
		await ui.findByText("没有命中");
		await press("冲突处理");
		await press("用 B 替代 A");
		await press("取消");
		const one = { op: "quality", id: "1", revision: 2 };
		const pair = { ...one, other: "3", otherRevision: 4 };
		assert.deepEqual(calls, [{ op: "list" }, { op: "quality", mode: "lean" }, { ...one, action: "yes" }]);
		await press("用 B 替代 A");
		await press("确认替代");
		await ui.findByText("暂无待处理冲突");
		await press("记忆质量");
		await press("撤销替代");
		await waitFor(() => assert.equal(ui.queryByText("撤销替代"), null));
		await user.type(ui.getByLabelText("搜索记忆质量"), "蓝杉");
		await press("关联 0");
		assert.deepEqual(
			ui.getAllByRole("button", { name: /^关联：/ }).map((b) => b.textContent),
			["关联：支付接口使用白杉"],
		);
		await press("关联：支付接口使用白杉");
		await press("解除关联");
		await ui.findByRole("button", { name: "关联 0" });
		await press("科研经验");
		const save = ui.getByRole("button", { name: "保存到项目" });
		assert.ok(save.hasAttribute("disabled"));
		await user.type(ui.getByLabelText("实验目标"), "  测试  ");
		assert.ok(save.hasAttribute("disabled"));
		await user.selectOptions(ui.getByLabelText("目标项目"), "aa1");
		const result = ui.getByLabelText("结果与指标");
		await user.click(result);
		await user.paste("值".repeat(790));
		assert.ok(save.hasAttribute("disabled"));
		await user.clear(result);
		await user.type(result, "通过");
		await user.click(save);
		await waitFor(() =>
			assert.deepEqual(calls.slice(3), [
				{ ...pair, action: "replace" },
				{ ...pair, action: "restore" },
				{ ...pair, action: "relate" },
				{ ...pair, action: "unlink" },
				{ op: "save", binding: "aa1", scope: "project", text: "【实验经验】\n实验目标：测试\n结果与指标：通过" },
			]),
		);
		await click("关闭记忆中心");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
