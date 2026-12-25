import assert from "node:assert/strict";
import { it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { OpenConversationProvider, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { fireEvent, waitFor } from "@testing-library/dom";
import { MainInsert, Pane, usePrefill } from "../pane.tsx";
import { defaults, Side, type State } from "../plugin.ts";
import web, { selectedText } from "../web.tsx";

const session = ids.session("sample");
const conversation = ids.conversation("1");
const where = { session, conversation, workspace: session };
const initial: State = { turns: [], snapshot: 0, count: 0, choice: "", provider: "" };
const model = (provider: string): ModelChoice => ({
	provider: provider as ModelChoice["provider"],
	model: ids.model("main"),
	thinking: "off",
});
function Controls() {
	const prefill = usePrefill(session, conversation);
	return (
		<button type="button" onClick={() => prefill(selectedText(document.querySelector("[data-coding-session]")))}>
			Prefill
		</button>
	);
}

it("uses only the side RPC, streams until cancel, quotes once, detects provider changes and confirms clear", async () => {
	const thread = standInValue(initial);
	const main = standInValue(model("p1"));
	const inserted: string[] = [];
	const calls: string[] = [];
	let catalog = ["main", "other"];
	const stopped = Promise.withResolvers<void>();
	let request: { id: string; question: string; choice: string; provider: string; limits?: typeof defaults };
	const page = await pageStandIns(
		{
			tree: {
				workspace: ids.workspace("root"),
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				children: [{ workspace: session, kind: ids.kind("pi.sessions.session"), name: "Test" }],
			},
			builtIns: ["things", "transcript", "preferences", "mentions"],
			facets: [{ name: "tswy.side-chat", facet: web }],
			serve: [
				{
					serve: (host) => {
						host.serve(
							ConversationChoice,
							(_params, _principal, _grant, self) => ({
								model: main.watch(self),
								name: constant(null),
								archived: constant(false),
							}),
							{ admit: () => constant(allow({})) },
						);
					},
				},
				{
					session,
					serve: (host) => {
						host.serve(
							Side,
							(_params, _principal, _grant, self) => ({
								thread: () => thread.watch(self),
								models: async () => ({
									provider: main.value.provider,
									current: "main",
									models: catalog,
								}),
								refresh: async () => {
									calls.push("refresh");
									thread.set({ ...thread.value, snapshot: 1, count: 3, provider: "p1" });
									return null;
								},
								clear: async () => {
									calls.push("clear");
									thread.set(initial);
									return null;
								},
								ask: async (args) => {
									calls.push("ask");
									request = args;
									const turn = {
										id: args.id,
										question: args.question,
										answer: "**partial**",
										status: "running" as const,
										tokens: 0,
										model: "main",
									};
									thread.set({ ...thread.value, turns: [turn] });
									await stopped.promise;
									thread.set({ ...thread.value, turns: [{ ...turn, status: "stopped" }] });
									return null;
								},
								cancel: async ({ id }) => {
									calls.push(`cancel:${id}`);
									stopped.resolve();
									return null;
								},
							}),
							{
								admit: ({ conversation: key }) =>
									constant(
										allow({
											granted:
												key === conversation ? (["read", "send", "stop"] as const) : (["read"] as const),
										}),
									),
							},
						);
					},
				},
			],
		},
		ctx,
	);
	try {
		page.render(
			<SessionSideProvider value={{ area: "a", open: () => {} }}>
				<OpenConversationProvider value={(key) => assert.equal(key, conversation)}>
					<div data-coding-session={session}>
						<div data-pane-body="" data-pane="transcript">
							<div data-transcript-markdown="">quoted</div>
							<p>outside</p>
						</div>
					</div>
					<Controls />
					<MainInsert where={where} insert={(text) => inserted.push(String(text))} focus={() => {}} />
					<Pane session={session} conversation={conversation} />
				</OpenConversationProvider>
			</SessionSideProvider>,
		);
		const { screen, user } = page;
		await screen.findByText("Follow main · main");
		const field = screen.getByRole("textbox") as HTMLTextAreaElement;
		const button = (name: string) => screen.getByRole("button", { name });
		const selected = screen.getByText("quoted");
		const selection = document.getSelection()!;
		const range = document.createRange();
		range.selectNodeContents(selected);
		selection.addRange(range);
		assert.equal(selectedText(document.querySelector("[data-coding-session]")), "quoted");
		range.setEnd(screen.getByText("outside"), 1);
		assert.equal(selectedText(document.querySelector("[data-coding-session]")), "");
		range.selectNodeContents(selected);
		fireEvent.click(button("Prefill"));
		await waitFor(() => assert.equal(field.value, "> quoted\n\n"));
		assert.deepEqual(calls, []);
		await user.click(button("Refresh snapshot"));
		await screen.findByText(/3 messages/);
		await user.type(field, "why");
		fireEvent.keyDown(field, { key: "Enter", isComposing: true });
		assert.deepEqual(calls, ["refresh"]);
		await user.keyboard("{Enter}");
		await screen.findByText(/partial/);
		assert.equal(request!.choice, "");
		assert.equal(request!.provider, "p1");
		assert.deepEqual(request!.limits, defaults);
		await user.click(button("Stop side chat"));
		await screen.findByText("Stopped");
		await user.click(button("Quote in main draft"));
		await waitFor(() => assert.deepEqual(inserted, ["\n\n> **partial**\n\n"]));
		main.set(model("p2"));
		await screen.findByText(/provider changed/);
		await user.type(field, "again{Enter}");
		await user.click(button("Clear side chat"));
		await screen.findByText("Clear this side chat?");
		assert.deepEqual(calls, ["refresh", "ask", `cancel:${request!.id}`]);
		await user.click(button("Clear"));
		await screen.findByText("Ask without interrupting");
		assert.deepEqual(calls, ["refresh", "ask", `cancel:${request!.id}`, "clear"]);
		assert.equal(inserted.length, 1);
		await screen.findByText("Follow main · main");
		await user.type(field, "local draft");
		page.render(<div>away</div>);
		await screen.findByText("away");
		page.render(<Pane session={session} conversation={conversation} />);
		await screen.findByText("Follow main · main");
		const restored = screen.getByRole("textbox") as HTMLTextAreaElement;
		assert.equal(restored.value, "local draft");
		await user.click(screen.getByLabelText("Side chat model"));
		await user.click(await screen.findByRole("option", { name: "other" }));
		catalog = ["main"];
		main.set({ ...model("p2"), thinking: "low" });
		await screen.findByText(/no longer available/);
		await user.type(restored, "{Enter}");
		assert.equal(calls.length, 4);
		assert.equal((button("Send to side chat") as HTMLButtonElement).disabled, true);
		await user.click(screen.getByLabelText("Side chat model"));
		await user.click(await screen.findByRole("option", { name: "Follow main · main" }));
		await waitFor(() => assert.equal((button("Send to side chat") as HTMLButtonElement).disabled, false));
		page.behavior.setLanguage("zh-Hans");
		await screen.findByText("随时提问，不打断主对话");
		page.behavior.setLanguage("zh-Hant");
		await screen.findByText("隨時提問，不打斷主對話");
		page.render(<Pane session={session} conversation={ids.conversation("2")} />);
		await screen.findByText("授權或模型無法使用。");
		assert.equal(screen.queryByRole("textbox"), null);
		page.render(<Pane session={session} conversation={conversation} />);
		assert.equal(((await screen.findByRole("textbox")) as HTMLTextAreaElement).value, "local draft");
		assert.deepEqual(page.errors, []);
	} finally {
		stopped.resolve();
		await page.close(ctx);
	}
});
