import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx, invalid } from "@earendil-works/pi-roam/v1";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { Manual } from "../plugin.ts";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
it("right-click regenerate survives menu dismissal and shows success, unchanged and failure", async () => {
	const pi = ids.workspace("pi"),
		id = ids.workspace("session");
	const calls: string[] = [];
	let done = () => {};
	const page = await pageStandIns(
		{
			as: { person: ids.person("test"), name: "owner", owner: true },
			serve: [
				{
					serve: (host) =>
						host.serve(
							Manual,
							({ session }) => ({
								regenerate: async () => {
									calls.push(session);
									if (calls.length === 1)
										await new Promise<void>((res) => {
											done = res;
										});
									if (calls.length === 3) throw invalid("args", "unavailable");
									return { changed: calls.length === 1, name: "小米股价" };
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
			facets: [{ name: "tswy.auto-title", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const click = async () => {
			await page.user.pointer({
				keys: "[MouseRight]",
				target: await page.screen.findByRole("link", { name: "看一下小米的股价" }),
			});
			await page.user.click(await page.screen.findByRole("menuitem", { name: "Regenerate title locally" }));
		};
		const notice = (k: string) => waitFor(() => assert.ok(document.querySelector(`[data-title-notice="${k}"]`)));
		await click();
		await notice("generating");
		await waitFor(() => assert.equal(calls.length, 1));
		done();
		await notice("updated");
		await click();
		await notice("same");
		await click();
		await notice("failed");
		assert.deepEqual(calls, [id, id, id]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
