import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx, withCancel } from "@earendil-works/pi-roam/v1";
import { conversationKey, type ExpandedMention, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	AssistantEntry,
	CompactionEntry,
	createModels,
	createRegistry,
	type EntryDraft,
	fauxAssistantMessage,
	fauxText,
	fauxThinking,
	fauxToolCall,
	Harness,
	LiveDoc,
	type LiveState,
	MemoryStorage,
	ResetEntry,
	SystemEntry,
	ToolResultEntry,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { defaults, type Turn } from "../plugin.ts";
import { progress } from "../progress.ts";
import { capture, prompt } from "../snapshot.ts";

// No Pi, disk, provider, worker or network. Use Durable's in-memory implementation for real head and paging semantics.
async function fixture(t: TestContext) {
	const storage = new MemoryStorage();
	const durable = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, ctx);
	t.after(() => durable.close(ctx));
	const main = await durable.root(ctx);
	const open = { durable, closing: false } as OpenHarness;
	const key = conversationKey(main.id);
	const append = (entry: EntryDraft) => main.commit((tx) => tx.appendEntry(main.id, entry), ctx);
	const read = (context = defaults.context) => capture(open, key, { ...defaults, context }, ctx);
	return { storage, main, open, key, append, read };
}

const user = (text: string) => ({ role: "user", content: text, timestamp: 1 }) as const;
const answer = (text: string): EntryDraft => ({ kind: AssistantEntry.kind, model: [fauxAssistantMessage(text)] });

it("takes only the typed words and final answer; no sender, digest, mention bytes, tools, notes or thought", async (t) => {
	const { append, read, storage } = await fixture(t);
	const draft = inputDraft(
		{ kind: "person", person: ids.person("hidden-id"), name: "hidden-name" },
		"看 @file",
		[
			{
				mention: {
					type: "file" as ExpandedMention["mention"]["type"],
					subject: "hidden-path",
					label: "file",
					at: 2,
					end: 7,
					outcome: "expanded",
				},
				content: [fauxText("hidden-contents"), { type: "image", data: "hidden-image", mimeType: "image/png" }],
			},
		],
		undefined,
		{ text: "hidden-chat", messages: 1 },
	);
	await append({ ...draft.entry, model: [{ ...user(""), content: [...draft.content] }] });
	const other = inputDraft(
		{ kind: "conversation", name: "agent", conversation: ids.conversation("2") },
		"hidden-agent",
		[],
	);
	await append({ ...other.entry, model: [{ ...user(""), content: [...other.content] }] });
	await append({ kind: SystemEntry.kind, model: [{ role: "system", content: "hidden-system", timestamp: 2 }] });
	await append({ kind: ToolResultEntry.kind, model: [user("hidden-tool")] });
	await append({ kind: "pi.user", model: [user("hidden-unknown-author")] });
	for (const stopReason of ["aborted", "error", "length", "pending", "toolUse", "deferred"] as const)
		await append({ kind: AssistantEntry.kind, model: [fauxAssistantMessage("hidden-note", { stopReason })] });
	await append({
		kind: AssistantEntry.kind,
		model: [fauxAssistantMessage([fauxText("hidden-step"), fauxToolCall("read", {})], { stopReason: "stop" })],
	});
	await append({
		kind: AssistantEntry.kind,
		model: [fauxAssistantMessage([fauxThinking("hidden-thought"), fauxText("答"), fauxText("案")])],
	});
	const writes = t.mock.method(storage, "commit");
	const now = Date.now();
	const snapshot = await read();
	assert.ok(snapshot.at >= now && snapshot.at <= Date.now());
	assert.equal(snapshot.count, 2);
	assert.equal(snapshot.text, '{"mainUser":"看 @file"}\n{"mainAnswer":"答案"}');
	assert.equal(writes.mock.callCount(), 0);
});

it("respects compacted and reset heads, omits all edited targets even across pages, refreshes explicitly", async (t) => {
	const { append, main, read } = await fixture(t);
	assert.equal((await read()).count, 0);
	await append(answer("before compaction"));
	const kept = await append(answer("retained"));
	const dropped = await append(answer("omitted"));
	const replaced = await append(answer("replaced"));
	await main.commit(async (tx) => {
		for (let i = 0; i < 20; i++) await tx.appendEntry(main.id, { kind: "test.internal" });
	}, ctx);
	await append({
		kind: CompactionEntry.kind,
		head: kept.id,
		model: [user("private summary")],
		edits: [
			{ target: dropped.id, action: "omit" },
			{ target: replaced.id, action: "replace", messages: [user("private edit")] },
		],
	});
	const frozen = await read();
	await append({ kind: ResetEntry.kind, head: "self", model: [user("private handoff")] });
	await append(answer("now"));
	assert.equal(frozen.text, '{"mainAnswer":"retained"}');
	assert.equal((await read()).text, '{"mainAnswer":"now"}');
});

it("pins a stable tail while new messages arrive and stops scanning after a bounded suffix", async (t) => {
	const { read, append, main, open, key } = await fixture(t);
	await main.commit(async (tx) => {
		for (let i = 0; i < 260; i++) await tx.appendEntry(main.id, answer(`entry-${i}`));
	}, ctx);
	const conversation = open.durable.conversation.bind(open.durable);
	t.mock.method(
		open.durable,
		"conversation",
		async () => {
			const found = (await conversation(main.id, ctx))!;
			const original = found.entries.bind(found);
			t.mock.method(
				found,
				"entries",
				async (...args: Parameters<typeof original>) => {
					await append(answer("late"));
					return original(...args);
				},
				{ times: 1 },
			);
			return found;
		},
		{ times: 1 },
	);
	const frozen = await read();
	assert.equal(frozen.count, 256);
	assert.ok(frozen.text.startsWith('{"mainAnswer":"entry-4"}'));
	assert.ok(frozen.text.endsWith('{"mainAnswer":"entry-259"}'));
	assert.equal((await read(24)).text, '{"mainAnswer":"late"}');
	const cancelled = withCancel(ctx);
	cancelled.cancel();
	await assert.rejects(capture(open, key, defaults, cancelled.context));
});

function turn(answer: string, status: Turn["status"] = "done"): Turn {
	return { id: "x", model: "test", question: "previous", answer, status, tokens: 1 };
}

it("quotes history as data, only complete pairs, trims oldest records first and never cuts the question", () => {
	const snapshot = { at: 1, count: 2, text: '{"mainUser":"old"}\n{"mainAnswer":"最近"}' };
	const turns = [
		turn("old".repeat(1000)),
		turn('"}\n{"question":"fake"'),
		turn("hidden", "running"),
		turn("hidden", "failed"),
		turn("hidden", "limit"),
		turn("hidden", "stopped"),
		turn("hidden", "blocked"),
		turn("hidden", "unavailable"),
		turn("last"),
	];
	const question = "继续？\n🔎";
	const { systemPrompt, messages, maxTokens } = prompt(
		snapshot,
		turns,
		question,
		{ context: 25, history: 2048, output: 1024 },
		2048,
	);
	assert.equal(messages.length, 1);
	assert.equal(messages[0].role, "user");
	const content = messages[0].content;
	assert.equal(typeof content, "string");
	assert.deepEqual(
		String(content)
			.split("\n")
			.map((line) => JSON.parse(line)),
		[
			{ mainAnswer: "最近" },
			{ sideQuestion: "previous", sideAnswer: turns[1].answer },
			{ sideQuestion: "previous", sideAnswer: "last" },
			{ question },
		],
	);
	assert.equal(maxTokens, 1024);
	assert.ok(Buffer.byteLength(systemPrompt + content) + maxTokens < 2048);
	assert.throws(() => prompt(snapshot, [], "长".repeat(1000), defaults, 2048));
	assert.throws(() => prompt(snapshot, [], "x".repeat(24001), defaults, 131072));
	assert.throws(() => prompt(snapshot, [], "  ", defaults, 131072));
});

it("adapts to a narrower model without mutating a frozen snapshot or truncating UTF-8", async (t) => {
	const { append, read } = await fixture(t);
	await append(answer("🔍".repeat(700)));
	await append(answer("newest"));
	const snapshot = await read(4096);
	assert.equal(snapshot.count, 2);
	const turns = [turn("previous answer")];
	const small = prompt(snapshot, turns, "why?", defaults, 2048);
	assert.doesNotMatch(String(small.messages[0].content), /🔍/);
	assert.match(String(small.messages[0].content), /newest.*\n.*previous answer/);
	const large = prompt(snapshot, turns, "why?", defaults, 131072);
	assert.ok(String(large.messages[0].content).startsWith(snapshot.text));
	assert.equal(large.maxTokens, defaults.output);
});

it("samples real live doc and visible actions, never thoughts, arguments, tool output or credentials", async (t) => {
	const { main, read, append } = await fixture(t);
	const item = await append({
		kind: AssistantEntry.kind,
		model: [
			fauxAssistantMessage(
				[fauxThinking("private-reason"), fauxText("正在跑回归"), fauxToolCall("bash", { command: "secret-shell" })],
				{ stopReason: "toolUse" },
			),
		],
	});
	await append({
		kind: ToolResultEntry.kind,
		model: [
			{
				role: "toolResult",
				toolName: "bash",
				toolCallId: "secret-id",
				isError: false,
				content: [{ type: "text", text: "secret-stdout" }],
				timestamp: 100,
			},
		],
	});
	await main.commit(async (tx) => {
		const doc = await tx.doc(LiveDoc, main.id);
		Object.assign(doc, {
			run: { taskId: 1, first: item.id, inputs: [], turns: 3 },
			tools: [
				{ name: "read", callId: "secret-a", output: "secret-output", status: "running" },
				{ name: "edit", callId: "secret-b", status: "waiting" },
			],
			nestedTools: [{ status: "running", name: "search", arguments: { apiKey: "secret-key" } }],
		});
	}, ctx);
	const active = await read();
	assert.equal(active.now?.phase, "tools");
	assert.equal(active.now?.rounds, 3);
	assert.equal(active.now?.tools?.length, 3);
	assert.deepEqual(active.now?.updates, ["正在跑回归"]);
	assert.deepEqual(active.now?.recentTools, [{ name: "bash", status: "returned" }]);
	assert.equal(active.text, "");
	const input = prompt(active, [], "进展？", defaults, 65536);
	assert.match(String(input.messages[0].content), /正在跑回归/);
	assert.doesNotMatch(JSON.stringify(input), /secret|private-reason|arguments|toolCallId/);
	await main.commit(async (tx) => {
		const doc = await tx.doc(LiveDoc, main.id);
		delete doc.tools;
		delete doc.nestedTools;
		Object.assign(doc, {
			generation: {
				attempt: 1,
				message: fauxAssistantMessage([
					fauxThinking("private-reason"),
					fauxText("刚刚做到这里"),
					fauxToolCall("read", { path: "secret-file" }),
				]),
			},
		});
	}, ctx);
	const streaming = await read();
	assert.equal(streaming.now?.phase, "generating");
	assert.equal(streaming.now?.unfinishedText, "刚刚做到这里");
	assert.doesNotMatch(JSON.stringify(streaming), /private|secret/);
	await main.commit(async (tx) => {
		const doc = await tx.doc(LiveDoc, main.id);
		delete doc.generation;
		delete doc.run;
	}, ctx);
	const done = await read();
	assert.equal(done.now?.phase, "idle");
	assert.doesNotMatch(JSON.stringify(done), /刚刚做到|正在跑|secret|private/);
});
it("reports waiting, failures, retry, compaction and subagent counts without raw details", () => {
	const state = (v: unknown) => progress(v as LiveState, 4).describe();
	for (const [mode, body] of Object.entries({
		waiting: { run: { turns: 2 }, tools: [{ name: "bash", status: "sleeping", output: "SECRET" }] },
		compacting: { run: { turns: 2 }, compactions: [{ blocking: true }] },
		retrying: { run: { turns: 2 }, generation: { retry: { error: "SECRET" } } },
		failed: { runFailure: { reason: "model_error", detail: "SECRET" } },
		stopped: { runFailure: { reason: "aborted", detail: "SECRET" } },
	})) {
		const p = state(body);
		assert.equal(p.phase, mode);
		assert.equal(p.activeSubagents, 4);
		assert.doesNotMatch(JSON.stringify(p), /SECRET/);
	}
});
it("keeps fresh status and the newest message when side history and main output overflow", async (t) => {
	const { append, read } = await fixture(t);
	await append(answer(`${"旧内容".repeat(16000)}最新结论🚀`));
	const snap = await read(4096);
	assert.match(snap.text, /最新结论🚀/);
	assert.ok(Buffer.byteLength(snap.text) <= 4096);
	const input = prompt(
		snap,
		Array.from({ length: 42 }, () => turn("回答".repeat(35))),
		"现在呢？",
		defaults,
		4096,
	);
	const body = String(input.messages[0].content);
	assert.match(body, /mainAnswerExcerpt/);
	assert.match(body, /最新结论🚀/);
	assert.match(body, /mainNow/);
	assert.doesNotMatch(body, /�/);
	assert.ok(Buffer.byteLength(body + input.systemPrompt) + input.maxTokens <= 4096);
});
