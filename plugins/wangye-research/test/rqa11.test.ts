import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { createElement as h, useState } from "react";
import { Dashboard, p } from "../plugin.ts";
import type { Snapshot } from "../types.ts";

const { useRegistry, useMessageText } = await import("@earendil-works/pi-roam/v1/web");
const { SessionParts } = await import("@earendil-works/pi-roam/v1/web/transcript");
const { default: facet } = await import("../web.tsx");
const session = ids.session("01a2b0f3-0000-7000-8000-000000000011");
const base = { session, conversation: ids.conversation("1") };
// 模拟会话宿主，仅按 SessionParts 的菜单和位置契约布置；实际标题、命令与面板由插件提供。
function Frame() {
	const parts = useRegistry(SessionParts) ?? [];
	const text = useMessageText();
	const [menu, toggle] = useState(false);
	const [active, open] = useState("");
	const side = {
		area: "test",
		open(token: unknown) {
			if (typeof token === "object" && token && "part" in token) open(String(token.part));
		},
	};
	const entries = parts.filter((e) => e.slot === "side");
	const selected = entries.find((e) => e.part === active);
	const panel = selected && h(selected.component, { ...base, piece: selected.pieceOf(undefined), onPiece: () => {} });
	return h(
		"main",
		null,
		entries.map((e) =>
			e.commands && e.part.startsWith(p.name) ? h(e.commands, { key: e.part, ...base, side }) : null,
		),
		h("button", { type: "button", onClick: () => toggle(!menu) }, "+"),
		menu &&
			entries
				.filter((e) => e.opens === "menu")
				.map((e) =>
					h(
						"button",
						{
							type: "button",
							key: e.part,
							onClick: () => {
								open(e.part);
								toggle(false);
							},
						},
						text(e.title),
					),
				),
		h("article", null, "合成消息", h("input"), selected?.placement !== "beside" && panel),
		selected?.placement === "beside" && h("aside", null, panel),
	);
}
for (const auto of [false, true])
	test(auto ? "版本更新自动分屏" : "会话 + 打开科研看板", { timeout: 20000 }, async (t) => {
		const dir = await mkdtemp(join(tmpdir(), "rqa11-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const file = join(dir, "mock.json");
		const snapshot: Snapshot = {
			version: 1,
			active: "a",
			boards: [
				{
					id: "a",
					revision: 1,
					updated: 1,
					title: "合成实验",
					blocks: [{ kind: "metric", title: "合成指标", value: 117 }],
				},
			],
		};
		await writeFile(file, JSON.stringify(snapshot));
		let published = !auto;
		const seen: string[] = [];
		const ready = Promise.withResolvers<void>();
		const page = await pageStandIns(
			{
				builtIns: ["preferences", "transcript"],
				facets: [{ name: p.name, facet }],
				serve: [
					{
						serve(host) {
							host.serve(
								Dashboard,
								({ session }) => ({
									async run({ json }) {
										seen.push(session);
										ready.resolve();
										const op = JSON.parse(json).op;
										return {
											json:
												op === "status"
													? JSON.stringify({
															version: published ? 1 : 0,
															active: published ? "a" : "",
															updated: 1,
														})
													: op === "list" && published
														? await readFile(file, "utf8")
														: "{}",
										};
									},
								}),
								{ admit: () => constant(allow({})) },
							);
						},
					},
				],
			},
			ctx,
		);
		try {
			page.render(h(Frame));
			const { screen, user } = page;
			const input = await screen.findByRole("textbox");
			await user.type(input, "draft");
			assert.equal(screen.queryByRole("complementary"), null);
			if (auto) {
				await ready.promise;
				published = true;
			} else {
				await user.click(screen.getByRole("button", { name: "+" }));
				await user.click(screen.getByRole("button", { name: "科研看板" }));
			}
			const metric = await screen.findByText("合成指标");
			assert.ok(screen.getByRole("complementary").contains(metric));
			assert.ok(!screen.getByRole("article").contains(metric));
			assert.ok(screen.getByRole("textbox") === input);
			if (auto) assert.ok(document.activeElement === input);
			assert.equal((input as HTMLInputElement).value, "draft");
			assert.deepEqual([...new Set(seen)], [session]);
			assert.deepEqual(page.errors, []);
		} finally {
			await page.close(ctx);
		}
	});
