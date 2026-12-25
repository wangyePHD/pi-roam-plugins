import assert from "node:assert/strict";
import { it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as ctx,
	defineFacet,
	PI_WORKSPACE,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { fireEvent, waitFor } from "@testing-library/dom";
import { accessMessages } from "../access.tsx";
import { dayKey, midnight } from "../days.ts";
import { detailMessages } from "../detail-messages.ts";
import { apply, empty } from "../domain.ts";
import { TodoList } from "../list.tsx";
import { listMessages } from "../list-messages.ts";
import { type Item, Preview, projects, Todos } from "../plugin.ts";

const web = defineFacet((_, self) => {
	self.contribute(Translations, [
		...listMessages.translations,
		...detailMessages.translations,
		...accessMessages.translations,
	]);
});

it("manual to-dos: IME, order, completion, folding, delete and undo", async () => {
	const book = empty();
	const preview = standInValue<boolean>(false);
	const list = standInValue<Item[]>([]);
	const calls: string[] = [];
	function run(action: string, data: unknown) {
		calls.push(action);
		const items = apply(book, { action, data }).items ?? [];
		list.set(structuredClone(book.list));
		return items as Item[];
	}
	const page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "tswy.todo", facet: web }],
			selections: [{ selection: projects, workspace: PI_WORKSPACE, rows: [] }],
			serve: [
				{
					serve: (host) =>
						host.serve(
							Preview,
							(_, __, ___, self) => ({
								shown: preview.watch(self),
								close: async () => {
									preview.set(false);
									return null;
								},
							}),
							{
								admit: () => constant(allow({ person: ids.person("sample") })),
							},
						),
				},
				{
					serve: (host) =>
						host.serve(
							Todos,
							(_params, _principal, _grant, self) => ({
								list: list.watch(self),
								pending: constant([]),
								grants: constant([]),
								add: async (data) => run("add", data),
								edit: async (data) => run("edit", data)[0]!,
								remove: async (data) => run("remove", data)[0]!,
								complete: async (data) => run("complete", data)[0]!,
								undo: async (data) => run("undo", data)[0]!,
								move: async (data) => {
									run("move", data);
									return null;
								},
								decide: async () => null,
								grant: async () => null,
							}),
							{ admit: () => constant(allow({ person: ids.person("sample") })) },
						),
				},
			],
		},
		ctx,
	);
	try {
		page.render(<TodoList root={PI_WORKSPACE} model={{} as RailModel} />);
		const { screen, user } = page;
		const panel = (await screen.findByRole("region", { name: "To-dos" })) as HTMLElement;
		const rows = () => Array.from(panel.querySelectorAll<HTMLElement>("[data-todo-id]"));
		const count = (n: number) => waitFor(() => assert.equal(rows().length, n));
		await user.click(screen.getByRole("button", { name: "Add a to-do" }));
		const input = screen.getByRole("textbox") as HTMLInputElement;
		fireEvent.change(input, { target: { value: "检查日志" } });
		fireEvent.keyDown(input, { key: "Enter", isComposing: true });
		fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
		assert.deepEqual(calls, []);
		await user.keyboard("{Enter}");
		await count(1);
		assert.equal(book.list[0]?.title, "检查日志");
		await user.type(input, "Review{Enter}");
		await count(2);
		await user.keyboard("{Escape}");
		assert.equal(screen.queryByRole("textbox") === null, true);
		const resize = panel.querySelector("[data-todo-resize]")!;
		fireEvent.keyDown(resize, { key: "ArrowUp" });
		await waitFor(() => assert.equal(panel.style.maxHeight, "276px"));
		const dataTransfer = { setData: () => {} };
		fireEvent.dragStart(rows()[0]!, { dataTransfer });
		fireEvent.dragOver(rows()[1]!, { dataTransfer });
		fireEvent.drop(rows()[1]!, { dataTransfer });
		await waitFor(() => assert.equal(rows()[0]?.dataset.todoId, book.list.find((x) => x.title === "Review")?.id));
		assert.equal(calls.at(-1), "move");
		await user.click(rows()[0]!.querySelector("button")!);
		await count(1);
		await user.click(panel.querySelector("[data-todo-done]")!);
		await count(2);
		await user.click(rows()[1]!.querySelector("button")!);
		await waitFor(() => assert.equal(book.list[0]?.done, 0));
		const fold = panel.querySelector("[data-todo-fold]")!;
		await user.click(fold);
		await count(0);
		await user.click(fold);
		await count(2);
		assert.equal(panel.style.maxHeight, "276px");
		await user.pointer({ keys: "[MouseRight]", target: rows()[0]! });
		await user.click(await screen.findByText("Delete"));
		await count(1);
		await user.click(await screen.findByText("Undo"));
		await count(2);
		assert.deepEqual(calls, ["add", "add", "move", "complete", "complete", "remove", "undo"]);
		await user.click(screen.getByRole("button", { name: "Add a to-do" }));
		fireEvent.pointerDown(document.body);
		await waitFor(() => assert.equal(screen.queryByRole("textbox") === null, true));
		const now = Date.now();
		const old = midnight(now, -3);
		const seed = book.list[0]!;
		list.set([
			seed,
			{ ...seed, id: "y", created: midnight(now, -1), title: "Yesterday task" },
			{ ...seed, id: "earlier", created: old, title: "Earlier task" },
			{ ...seed, id: "complete", created: old, done: now, title: "Finished today" },
		]);
		await screen.findByText("Yesterday");
		const days = () => Array.from(panel.querySelectorAll("[data-todo-day]"), (e) => e.getAttribute("data-todo-day"));
		assert.deepEqual(days(), [
			`open:${dayKey(now)}`,
			`open:${dayKey(midnight(now, -1))}`,
			`open:${dayKey(old)}`,
			`done:${dayKey(now)}`,
		]);
		await count(3);
		await user.click(panel.querySelectorAll("[data-todo-day]")[2]!);
		await count(4);
		await user.click(screen.getAllByText("Today")[0]!);
		await count(3);
		await user.pointer({ keys: "[MouseRight]", target: fold });
		await user.click(await screen.findByText("Flat list"));
		await count(4);
		assert.deepEqual(days(), []);
		await user.pointer({ keys: "[MouseRight]", target: fold });
		await user.click(await screen.findByText("Group by date"));
		await count(3);
		assert.ok(screen.getByText("Earlier task"));
		assert.equal(screen.queryByText(seed.title), null);
		preview.set(true);
		await screen.findByText("Improve session caching");
		const demo = screen.getByRole("region", { name: "To-dos" }) as HTMLElement;
		await user.click(demo.querySelectorAll("[data-todo-day]")[1]!);
		await screen.findByText("Explore text annotations");
		await user.click(screen.getByText("Exit demo"));
		await screen.findByText("Earlier task");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(ctx);
	}
});
