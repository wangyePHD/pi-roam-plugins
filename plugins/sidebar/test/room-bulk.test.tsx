import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor, within } from "@testing-library/dom";

// Both plugin sources must use the same Chord registry in the stand-in host.
const hooks = registerHooks({
	resolve(specifier, context, next) {
		return next(
			specifier,
			specifier === "@earendil-works/pi-roam/v1" ? { ...context, parentURL: import.meta.url } : context,
		);
	},
});
const { RoomKind } = await import("../../agent-room/contract.ts");
const { default: web } = await import("../web.tsx");
hooks.deregister();

function App() {
	return <PageView current page={usePageView()} />;
}
it("selects rooms without navigation, confirms removal and protects running rooms", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi");
	const removed: string[] = [];
	const page = await pageStandIns(
		{
			language: "zh-Hans",
			tree: {
				workspace: pi,
				name: "Root",
				kind: ids.kind("pi.things.pi"),
				things: ["a", "b", "c"].map((name) => ({
					name,
					thing: ids.thing(name, RoomKind),
					kind: RoomKind.name,
					ticks: ["read", "write"],
				})),
			},
			serve: [
				standIn(RoomKind, ({ self, thing }) => ({
					task: () => standInValue("").watch(self),
					mode: () => standInValue("parallel").watch(self),
					chat: () => standInValue([]).watch(self),
					members: () => standInValue([]).watch(self),
					configure: async () => null,
					followUp: async () => null,
					start: async () => null,
					stop: async () => null,
					status: () => standInValue(String(thing) === "b" ? "running" : "done").watch(self),
					createdAt: () => standInValue(1).watch(self),
					cwd: () => standInValue("/tmp").watch(self),
				})),
			],
			answers(call) {
				if (call.method === "removeThing") {
					removed.push((call.args as { thing: string }).thing);
					return null;
				}
				return undefined;
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const selector = (s: string) => document.querySelector<HTMLElement>(s)!;
		await waitFor(() => assert.ok(selector("[data-sidebar-tab=rooms]")));
		await page.user.click(selector("[data-sidebar-tab=rooms]"));
		await waitFor(() => assert.ok(selector("[data-sidebar-room=b] [data-sidebar-running]")));
		const url = page.history.url;
		const rail = within(selector("[data-sidebar-rooms]"));
		const press = async (name: string) =>
			page.user.click(await rail.findByRole("button", { name }, { timeout: 1500 }));
		// Selecting from the toolbar exposes folded rooms; leaving selection restores the personal folds.
		await page.user.click(await page.screen.findByRole("button", { name: "多选协作室" }));
		await page.user.click(selector("[data-sidebar-room=c] input"));
		await press("置顶");
		await waitFor(() => assert.ok(selector("[data-room-group=pinned] [data-sidebar-room=c]")));
		assert.ok(selector("[data-room-group=rooms] [data-sidebar-room=b] [data-room-state=running]"));
		assert.ok(selector("[data-room-group=rooms] [data-sidebar-room=a] [data-room-state=done]"));
		await page.user.click(selector("[data-room-group=pinned] [data-sidebar-head] button"));
		assert.equal(selector("[data-sidebar-room=c]"), null);
		await page.user.click(await page.screen.findByRole("button", { name: "多选协作室" }));
		await waitFor(() => assert.ok(selector("[data-sidebar-room=c] input")));
		await press("退出多选");
		await waitFor(() => assert.equal(selector("[data-sidebar-room=c]"), null));
		await page.user.click(selector("[data-room-group=pinned] [data-sidebar-head] button"));
		await waitFor(() => assert.ok(selector("[data-sidebar-room=c] a")));
		fireEvent.click(selector("[data-sidebar-room=c] a"), { metaKey: true });
		fireEvent.click(selector("[data-sidebar-room=a]"), { shiftKey: true });
		await waitFor(() => assert.equal(document.querySelectorAll("[data-bulk-selected]").length, 3));
		assert.equal(page.history.url, url);
		await press("删除");
		assert.deepEqual(removed, []);
		await press("取消");
		await press("删除");
		await press("确认删除 3 个");
		await waitFor(() => assert.deepEqual(removed, ["c", "a"]));
		await waitFor(() => assert.equal(document.querySelectorAll("[data-bulk-selected]").length, 1));
		assert.ok(selector("[data-sidebar-room=b][data-bulk-selected]"));
	} finally {
		await page.close(ctx);
	}
});
