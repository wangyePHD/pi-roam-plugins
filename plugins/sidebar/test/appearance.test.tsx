import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { lists, projects } from "../plugin.ts";
import web from "../web.tsx";

function App() {
	return <PageView current page={usePageView()} />;
}
it("edits one project through its native menu and shares its icon with session cards", async () => {
	localStorage.clear();
	const pi = ids.workspace("pi"),
		id = ids.workspace("studio"),
		child = ids.workspace("session");
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				children: [
					{
						workspace: id,
						kind: Project.name,
						name: "Studio",
						children: [{ workspace: child, kind: SessionWorkspace.name, name: "Release notes" }],
					},
				],
			},
			selections: [
				...Object.entries(lists).map(([key, selection]) => ({
					selection,
					workspace: pi,
					rows: key === "inbox" ? [child] : [],
				})),
				{ selection: projects, workspace: pi, rows: [id] },
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "commands", "sessions", "coding"],
			facets: [{ name: "tswy.sidebar", facet: web }],
			address: `/w/${pi}?app=pi.coding.app`,
		},
		ctx,
	);
	try {
		page.render(<App />);
		const button = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
		const tab = async (name: string) => page.user.click(await page.screen.findByRole("tab", { name }));
		const open = async () => {
			await page.user.pointer({
				keys: "[MouseRight]",
				target: await page.screen.findByRole("link", { name: "Studio" }),
			});
			await page.user.click(await page.screen.findByRole("menuitem", { name: "Customize appearance" }));
			await page.screen.findByRole("dialog", { name: "Customize appearance" });
		};
		const project = () => document.querySelector('[data-coding-fold="studio"] [data-project-glyph]');
		const close = () => waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
		await tab("Projects");
		await open();
		await button("#9959D8");
		await button("Terminal");
		await button("Save");
		await close();
		await waitFor(() => assert.equal(project()?.getAttribute("data-project-glyph"), "terminalIcon"));
		await tab("Sessions");
		await page.screen.findByRole("link", { name: "Release notes" });
		await waitFor(() =>
			assert.equal(
				document.querySelector<HTMLElement>('[data-sidebar-session="session"] [data-project-glyph="terminalIcon"]')
					?.style.color,
				"rgb(153, 89, 216)",
			),
		);
		await tab("Projects");
		await open();
		await button("Emoji");
		fireEvent.input(page.screen.getByLabelText("Enter or paste one emoji"), { target: { value: "👩🏽‍💻" } });
		fireEvent.change(page.screen.getByLabelText("Custom color"), { target: { value: "#ab1256" } });
		await button("Save");
		await close();
		await waitFor(() => assert.equal(project()?.textContent, "👩🏽‍💻"));
		assert.equal((project() as HTMLElement).style.color, "rgb(171, 18, 86)");
		await open();
		await button("Initial");
		await button("Save");
		await close();
		await waitFor(() => assert.equal(project()?.textContent, "S"));
		await open();
		await button("Restore default");
		await close();
		await waitFor(() => assert.equal(project(), null));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
