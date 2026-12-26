import assert from "node:assert/strict";
import { StringDecoder } from "node:string_decoder";
import { describe, it } from "node:test";
import { createTranslator, HARNESSES, type HarnessId } from "../runner.ts";

const draft = "临时计划，先检查…";
const answer = JSON.stringify({ type: "review", result: '检查✅\n"ok"\\文档', error: false });
const problem = "provider disconnected";
const item = (text: string) => ({ type: "item.completed", item: { type: "agent_message", text } });
const part = (text: string) => ({ type: "text", part: { text } });
const assistant = (text: string, stopReason = "stop", errorMessage?: string) => ({
	type: "message_end",
	message: { role: "assistant", content: [{ type: "text", text }], stopReason, errorMessage },
});

type Fixture = {
	start: object;
	preview: object;
	tool: object;
	failure: object;
	finish: (text: string) => object[];
};
const streams: Record<HarnessId, Fixture> = {
	claude: {
		start: { type: "system", subtype: "init" },
		preview: {
			type: "stream_event",
			event: { type: "content_block_delta", delta: { type: "text_delta", text: draft } },
		},
		tool: {
			type: "stream_event",
			event: { type: "content_block_start", content_block: { type: "tool_use", name: "Read" } },
		},
		failure: { type: "result", subtype: "error_during_execution", is_error: true, result: problem },
		finish: (result) => [{ type: "result", subtype: "success", is_error: false, result }],
	},
	codex: {
		start: { type: "turn.started" },
		preview: item(draft),
		tool: { type: "item.started", item: { type: "command_execution", command: "ls" } },
		failure: { type: "turn.failed", error: { message: problem } },
		finish: (text) => [item(text), { type: "turn.completed" }],
	},
	dsh: {
		start: { type: "session" },
		preview: { type: "text", text: draft },
		tool: { type: "tool_result", result: "README" },
		failure: { type: "final", reason: { kind: "failed", message: problem } },
		finish: (text) => [{ type: "final", text, reason: { kind: "completed" } }],
	},
	mcode: {
		start: { type: "exec.started" },
		preview: { type: "item.updated", item: { type: "agent_message", id: "a", contentDelta: draft } },
		tool: { type: "item.started", item: { type: "tool_call", toolCall: { name: "Read" } } },
		failure: { type: "exec.completed", result: { status: "failed", error: problem } },
		finish: (output) => [{ type: "exec.completed", result: { status: "succeeded", output } }],
	},
	opencode: {
		start: { type: "step_start" },
		preview: part(draft),
		tool: { type: "tool_use", part: { tool: "read", state: { output: "README" } } },
		failure: { type: "error", error: problem },
		finish: (text) => [part(text), { type: "step_finish", part: { reason: "stop" } }],
	},
	pi: {
		start: { type: "message_start", message: { role: "assistant" } },
		preview: { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: draft } },
		tool: { type: "tool_execution_end", result: { content: [{ type: "text", text: "README" }] } },
		failure: assistant(draft, "error", problem),
		finish: (text) => [assistant(text)],
	},
};

const encode = (events: object[]) => events.map((event) => JSON.stringify(event)).join("\n");
function replay(harness: HarnessId, input: string | string[], code: number | null = 0, file?: string) {
	const preview: string[] = [];
	const parser = createTranslator(harness, (text) => preview.push(text));
	for (const fragment of typeof input === "string" ? [input] : input) parser.feed(fragment);
	const result = parser.finalize(code, "", file);
	assert.ok(result, `${harness}: unexpected plain stdout fallback`);
	return { ...result, preview: preview.join("") };
}

// Same UTF-8 boundary as the child stdout decoder. Keep every replay reproducible.
function random(seed: number) {
	let state = seed;
	return (limit: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor((state / 2 ** 32) * limit);
	};
}
function fragments(input: string, next: (limit: number) => number) {
	const bytes = Buffer.from(input);
	const decoder = new StringDecoder("utf8");
	const chunks: string[] = [];
	for (let i = 0; i < bytes.length; ) {
		const end = i + 1 + next(37);
		chunks.push(decoder.write(bytes.subarray(i, end)));
		i = end;
	}
	chunks.push(decoder.end());
	return chunks;
}

for (const harness of HARNESSES) {
	const { start, preview, tool, failure, finish } = streams[harness];
	describe(`${harness} stream replay`, () => {
		it("keeps preview and outcome independent of byte boundaries, noise and prior attempt order", () => {
			for (let seed = 1; seed <= 96; seed++) {
				const next = random(seed);
				const prior = [preview, tool, failure, ...finish("old"), { type: "unknown" }];
				for (let i = prior.length - 1; i > 0; i--) {
					const j = next(i + 1);
					[prior[i], prior[j]] = [prior[j], prior[i]];
				}
				const events = [...prior, start, preview, tool, ...finish(answer)];
				const input = `\uFEFF${encode(events)}${next(2) ? "\n" : ""}`.replaceAll(
					"\n",
					() => ["\n", "\r\n", "\nwarn: update\n", "\nnull\n[]\n\n"][next(4)],
				);
				const result = replay(harness, fragments(input, next));
				const label = `seed ${seed}`;
				assert.equal(result.ok, true, label);
				assert.equal(result.text, answer, label);
				assert.equal(result.error, null, label);
				assert.ok(result.preview.includes(draft), label);
				assert.deepEqual(result, replay(harness, input), label);
			}
		});

		it("rejects every cut before the last terminal byte of an opened stream", () => {
			const prefix = `${encode([start, preview])}\n`;
			const terminal = encode(finish(answer));
			for (let i = 0; i < terminal.length; i++) {
				const result = replay(harness, [prefix, terminal.slice(0, i)]);
				assert.equal(result.ok, false, `cut ${i}`);
				assert.equal(result.text, null, `cut ${i}`);
				assert.ok(result.error, `cut ${i}`);
			}
		});

		it("does not promote truncated JSON envelopes or a preview followed by one", () => {
			const truncated = JSON.stringify(finish(answer)[0]).slice(0, -1);
			for (const prefix of ["", `${encode([preview])}\n`]) {
				const result = replay(harness, prefix + truncated);
				assert.equal(result.ok, false);
				assert.equal(result.text, null);
			}
		});

		it("never delivers a draft before a tool or an empty terminal answer", () => {
			for (const tail of [[tool], [tool, ...finish(" \t\n")]]) {
				const result = replay(harness, encode([preview, ...tail]));
				assert.equal(result.ok, false);
				assert.equal(result.text, null);
				assert.ok(result.preview.includes(draft));
			}
		});

		it("keeps late errors, including on zero exit, and never accepts a killed process", () => {
			const good = [start, ...finish(answer)];
			const failed = replay(harness, encode([...good, failure]));
			assert.equal(failed.ok, false);
			assert.ok(failed.error?.includes(problem));
			for (const code of [null, 1, 127]) {
				const result = replay(harness, encode(good), code);
				assert.equal(result.ok, false);
				assert.ok(result.error);
			}
		});

		it("cannot recycle a completed reply after a new attempt starts", () => {
			const result = replay(harness, encode([...finish(answer), start]));
			assert.equal(result.ok, false);
			assert.equal(result.text, null);
		});
	});
}

it("preserves the legacy plain fallback, including JSON-shaped room decisions", () => {
	for (const harness of HARNESSES) {
		const parser = createTranslator(harness, () => {});
		parser.feed(`a warning\n${answer}`);
		assert.equal(parser.finalize(0, ""), null);
	}
});

it("claude: error subtype and missing result override text deltas", () => {
	for (const result of [{ subtype: "error_max_turns", is_error: false, result: draft }, { subtype: "success" }]) {
		const parsed = replay("claude", encode([streams.claude.preview, { type: "result", ...result }]));
		assert.equal(parsed.ok, false);
		assert.ok(parsed.error);
	}
});

it("codex: a reconnect can succeed, but an error alone cannot revive the previous message", () => {
	const retry = { type: "error", message: "Reconnecting... 1/5" };
	const events = [item(draft), retry];
	assert.equal(replay("codex", encode(events)).ok, false);
	const result = replay("codex", encode([...events, ...streams.codex.finish(answer)]));
	assert.equal(result.ok, true);
	assert.equal(result.text, answer);
});

it("codex: -o is authoritative over progress, but cannot hide turn.failed", () => {
	const events = [item(draft), { type: "turn.completed" }];
	assert.equal(replay("codex", encode(events), 0, answer).text, answer);
	assert.equal(replay("codex", encode([...events, streams.codex.failure]), 0, answer).ok, false);
});

it("dsh: a completed final with no text cannot inherit progress", () => {
	const result = replay("dsh", encode([streams.dsh.preview, { type: "final", reason: { kind: "completed" } }]));
	assert.equal(result.ok, false);
	assert.equal(result.text, null);
});

it("mcode: turn and exec failures override progress even without an exec summary", () => {
	for (const type of ["turn.failed", "exec.failed", "error"]) {
		const result = replay("mcode", encode([streams.mcode.preview, { type, message: problem }]));
		assert.equal(result.ok, false);
		assert.ok(result.error?.includes(problem));
	}
});

it("opencode: interrupted or tool-only steps are not answers, the next completed step can be", () => {
	for (const reason of ["length", "tool-calls", "content-filter", "error"]) {
		const attempt = [part(draft), { type: "step_finish", part: { reason } }];
		assert.equal(replay("opencode", encode(attempt)).ok, false, reason);
		const result = replay(
			"opencode",
			encode([...attempt, streams.opencode.start, ...streams.opencode.finish(answer)]),
		);
		assert.equal(result.ok, true);
		assert.equal(result.text, answer);
	}
});

it("pi: a tool result at the end of the summary cannot deliver an earlier assistant reply", () => {
	const messages = [assistant(draft).message, { role: "toolResult", content: [] }];
	const result = replay("pi", encode([{ type: "agent_end", messages }]));
	assert.equal(result.ok, false);
	assert.equal(result.text, null);
});

it("reads a long line in tiny slices, followed by another record in the same chunk", () => {
	const text = "🚀检查".repeat(32768);
	const line = encode([{ type: "text", text }]);
	const chunks = [];
	for (let i = 0; i < line.length; i += 7) chunks.push(line.slice(i, i + 7));
	chunks.push('\r\n{"type":"text","text":"!"}');
	const result = replay("dsh", chunks);
	assert.equal(result.text, `${text}!`);
	assert.equal(result.preview, result.text);
});

it("claude: nested errors and incomplete message stops cannot deliver partial text", () => {
	for (const event of [
		{ type: "error", error: { message: problem } },
		{ type: "message_delta", delta: { stop_reason: "max_tokens" } },
		{ type: "message_delta", delta: { stop_reason: "tool_use" } },
	]) {
		const events = [streams.claude.preview, { type: "stream_event", event }];
		assert.equal(replay("claude", encode(events)).ok, false);
		assert.equal(replay("claude", encode([...events, ...streams.claude.finish(answer)])).ok, true);
	}
});

it("codex: unfinished edits, web and MCP tool calls invalidate previous commentary", () => {
	for (const type of ["file_change", "web_search", "mcp_tool_call"]) {
		const events = [item(draft), { type: "item.started", item: { type } }];
		assert.equal(replay("codex", encode(events)).ok, false, type);
	}
});

it("mcode: malformed or explicitly null completions cannot reuse an old item", () => {
	const old = { type: "item.completed", item: { type: "agent_message", id: "a", content: draft } };
	for (const terminal of [
		{ type: "item.completed", item: { type: "agent_message", id: "b" } },
		{ type: "exec.completed", result: null },
		{ type: "exec.completed", result: { status: "succeeded", output: null } },
	]) {
		assert.equal(replay("mcode", encode([old, terminal])).ok, false);
	}
});

it("mcode: authoritative exec output completes even if the stream skipped turn.completed", () => {
	const result = replay("mcode", encode([{ type: "turn.started" }, ...streams.mcode.finish(answer)]));
	assert.equal(result.text, answer);
});

it("pi: the newest assistant in the summary can close a missing message_end, not replay an old draft", () => {
	const old = assistant(draft);
	for (const last of [assistant("", "error", problem), assistant(""), assistant(answer)]) {
		const summary = { type: "agent_end", messages: [old.message, last.message] };
		const result = replay("pi", encode([old, summary]));
		assert.equal(result.text, last.message.content[0].text || null);
		assert.equal(result.ok, last.message.content[0].text === answer);
	}
	const stale = { type: "agent_end", messages: [old.message] };
	const interrupted = [old, streams.pi.preview, stale];
	assert.equal(replay("pi", encode(interrupted)).ok, false);
});

it("claude: interleaved partial tool inputs stay separate and repeated stops don't replay them", () => {
	const block = (index: number, type: string, fields = {}) => ({
		type: "stream_event",
		event: { type, index, ...fields },
	});
	const start = (i: number) => block(i, "content_block_start", { content_block: { type: "tool_use", name: "Read" } });
	const delta = (i: number, json: string) =>
		block(i, "content_block_delta", { delta: { type: "input_json_delta", partial_json: json } });
	const stop = (i: number) => block(i, "content_block_stop");
	const events = [
		start(0),
		delta(0, '{"path":"'),
		start(1),
		delta(1, '{"path":"b"}'),
		stop(1),
		delta(0, 'a"}'),
		stop(0),
		stop(1),
	];
	const result = replay("claude", encode([...events, ...streams.claude.finish(answer)]));
	assert.equal(result.preview, "\n🔧 Read：b\n\n🔧 Read：a\n");
	assert.equal(result.text, answer);
});

it("mcode: reasoning without an id cannot suppress an idless final message preview", () => {
	const events = [
		{ type: "item.updated", item: { type: "reasoning", contentDelta: draft } },
		{ type: "item.completed", item: { type: "agent_message", content: answer } },
	];
	const result = replay("mcode", encode(events));
	assert.ok(result.preview.endsWith(answer));
	assert.equal(result.text, answer);
});

it("mcode: a later summary without output cannot turn a failed item into a reply", () => {
	const events = [
		{ type: "item.completed", item: { type: "agent_message", content: draft } },
		{ type: "turn.failed", message: problem },
		{ type: "exec.completed", result: { status: "succeeded" } },
	];
	assert.equal(replay("mcode", encode(events)).ok, false);
});

it("opencode: a successful retry requires new text, even without explicit step_start", () => {
	const { preview, failure, finish } = streams.opencode;
	const result = replay("opencode", encode([preview, failure, ...finish(answer)]));
	assert.equal(result.ok, true);
	assert.equal(result.text, answer);
	assert.equal(replay("opencode", encode([preview, failure, ...finish("")])).ok, false);
});

it("pi: a new user message invalidates the old assistant reply", () => {
	const events = [assistant(draft), { type: "message_end", message: { role: "user", content: "again" } }];
	assert.equal(replay("pi", encode(events)).ok, false);
});

for (const [harness, event, category] of [
	[
		"pi",
		{
			type: "message_update",
			assistantMessageEvent: {
				type: "toolcall_end",
				toolCall: { name: "web_search", arguments: { query: "PRIVATE" } },
			},
		},
		"search",
	],
	["claude", streams.claude.tool, "read"],
	["mcode", streams.mcode.tool, "read"],
	["dsh", streams.dsh.tool, "result"],
	["codex", streams.codex.tool, "shell"],
	["opencode", { type: "tool_use", part: { tool: "edit", state: { input: "PRIVATE" } } }, "edit"],
] as const)
	it(`${harness}: sends only an activity category, even for fragmented tool calls`, () => {
		const seen: string[] = [];
		const parser = createTranslator(
			harness,
			() => {},
			(s) => seen.push(s),
		);
		for (const ch of `${JSON.stringify(event)}\n`) parser.feed(ch);
		assert.deepEqual(seen, [category]);
	});
