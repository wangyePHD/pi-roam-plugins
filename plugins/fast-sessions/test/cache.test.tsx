import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { ReadAt, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import web from "../web.tsx";

it("pageHold mounts the owner Cache and warms an unread link without showing a session", async () => {
	const id = ids.workspace("test-session");
	const page = await pageStandIns(
		{
			as: { person: ids.person("owner"), name: "Owner", owner: true },
			tree: {
				workspace: ids.workspace("pi"),
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				role: "admin",
				children: [
					{
						name: "Demo",
						workspace: id,
						kind: SessionWorkspace.name,
						marks: { [ReadAt.name]: 2 },
						facts: {
							attention: "none",
							touchedAt: ids.epochMs(12),
							summary: { main: ROOT_MAIN, run: "idle", busy: 0, answeredAt: 12 },
						},
					},
				],
			},
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding", "layout"],
			facets: [{ name: "tswy.fast-sessions", facet: web }],
			address: `/w/${ids.workspace("pi")}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(
			<nav data-coding-rail="">
				<div data-sidebar-session={id}>
					<a data-coding-row={id} href="#fake">
						Demo
					</a>
				</div>
			</nav>,
		);
		await waitFor(() => assert.ok(page.rendered("Cache").length));
		await new Promise((r) => setTimeout(r, 150));
		const moves = page.log.moves.length;
		const link = document.querySelector<HTMLAnchorElement>("[data-coding-row]")!;
		link.focus();
		await waitFor(() => assert.ok(page.rendered("Hold").length));
		await waitFor(() =>
			assert.ok(
				page.frames
					.holds()
					.some(
						(h) =>
							h.contract === "pi.sessions.agent-conversation" &&
							JSON.parse(h.params).session === id &&
							JSON.parse(h.params).conversation === ROOT_MAIN,
					),
			),
		);
		assert.equal(document.querySelector("[data-transcript-scroller],textarea,[data-coding-session]"), null);
		assert.equal(page.log.moves.length, moves);
		assert.equal(page.log.calls.length, 0);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
