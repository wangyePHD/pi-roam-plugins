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
it("V3.2 local extraction disclosure, usage and manual flush", async () => {
	const pi = ids.workspace("pi"),
		id = ids.workspace("session");
	const calls: unknown[] = [];
	const sync = { state: "就绪", last: 0, project: "", smart: true, inProject: true };
	const usage = {
		injections: 11,
		estimated: 120,
		skipped: 3,
		prompt: 96,
		output: 27,
		batches: 5,
		failures: 1,
		merged: 8,
		queued: 2,
	};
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
									if (command.op === "flush") Object.assign(usage, { queued: 0, batches: 6 });

									return { json: JSON.stringify({ items: [], enabled: true, sync, usage }) };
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
		await button("同步与提取设置");
		await screen.findByText(/本机 Ollama（qwen3:1.7b）.*仅使用规则提取.*5 轮或空闲 90 秒.*重启后丢弃.*GitHub/);
		await screen.findByText("本项目 · 本机累计");
		await screen.findByText("注入 11 次（估计 120 Token） · 跳过 3 次");
		await screen.findByText("本地模型实际用量：输入 96 Token · 输出 27 Token");
		await screen.findByText("合批 5 次 · 失败 1 次 · 最近召回压缩 8 条");
		await screen.findByText("当前待处理 2 轮");
		await button("立即合批");
		await screen.findByText("当前待处理 0 轮");
		await screen.findByText(/合批 6 次/);
		assert.ok((await screen.findByRole("button", { name: "立即合批" })).hasAttribute("disabled"));
		assert.deepEqual(calls, [{ op: "flush" }]);
		await button("关闭");
		await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "记忆管理" }), null));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
