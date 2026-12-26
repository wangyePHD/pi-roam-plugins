import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	buildInvocation,
	createTranslator,
	HARNESSES,
	type HarnessId,
	parseClaude,
	parseCodex,
	parseOpencode,
	parsePlain,
	startRun,
} from "../runner.ts";

function readEvents(harness: HarnessId, events: unknown[], stderr = "") {
	const preview: string[] = [];
	const stream = createTranslator(harness, (chunk) => preview.push(chunk));
	stream.feed(events.map((event) => JSON.stringify(event)).join("\n"));
	const result = stream.finalize(0, stderr);
	assert.ok(result, `${harness} fell back to raw JSON`);
	return { ...result, preview: preview.join("") };
}

function assistant(content: unknown[], stopReason?: string, errorMessage?: string) {
	return {
		type: "message_end",
		message: {
			role: "assistant",
			content,
			stopReason,
			errorMessage,
			usage: { input: 4, output: 2, cacheRead: 10, cost: { total: 0.25 } },
		},
	};
}
const text = { type: "text", text: "checking" };
const delta = { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "checking" } };
const tool = { type: "toolCall", name: "read" };
const toolResult = { type: "tool_execution_end", result: { content: [{ type: "text", text: "file contents" }] } };

describe("Pi final message", () => {
	it("keeps progress visible but never promotes earlier text when the final message has no answer", () => {
		for (const content of [[], [{ type: "thinking", thinking: "hmm" }], [{ type: "text", text: " \n" }]]) {
			const result = readEvents("pi", [
				delta,
				assistant([text, tool], "toolUse"),
				toolResult,
				assistant(content, "stop"),
			]);
			assert.equal(result.ok, false);
			assert.equal(result.text, null);
			assert.match(result.error ?? "", /no final answer/i);
			assert.match(result.preview, /checking/);
			assert.match(result.preview, /file contents/);
			assert.equal(result.tokens, 32);
			assert.equal(result.cacheReadTokens, 20);
			assert.equal(result.costUsd, 0.5);
		}
	});

	it("rejects interrupted streams and unfinished tool turns even with text", () => {
		for (const events of [
			[{ type: "session" }, { type: "agent_start" }],
			[delta],
			[assistant([text], "toolUse"), toolResult],
			[assistant([text, tool])],
			[assistant([text], "stop"), delta],
			[assistant([text], "pending")],
			[assistant([text], "deferred")],
			[assistant([text], "length")],
			[{ type: "startup", error: "model missing" }],
		]) {
			const result = readEvents("pi", events);
			assert.equal(result.ok, false);
			assert.equal(result.text, null);
			assert.ok(result.error);
		}
	});

	it("reports terminal failures and their usage despite exit zero and partial output", () => {
		for (const reason of ["error", "aborted"]) {
			const result = readEvents("pi", [delta, assistant([text], reason, "provider disconnected")]);
			assert.equal(result.ok, false);
			assert.equal(result.text, null);
			assert.match(result.error ?? "", new RegExp(reason));
			assert.match(result.error ?? "", /provider disconnected/);
			assert.equal(result.tokens, 16);
			assert.equal(result.costUsd, 0.25);
			assert.match(readEvents("pi", [assistant([], reason)]).error ?? "", new RegExp(reason));
		}
	});

	it("accepts a later real answer after retries and tools, without charging the agent summary twice", () => {
		const first = assistant([], "error", "retrying");
		const call = assistant([text, tool], "toolUse");
		const last = assistant(
			[
				{ type: "text", text: "all " },
				{ type: "text", text: "good" },
			],
			"stop",
		);
		const summary = { type: "agent_end", messages: [first.message, call.message, last.message] };
		for (const events of [[first, delta, call, toolResult, last, summary], [summary]]) {
			const result = readEvents("pi", events);
			assert.equal(result.ok, true);
			assert.equal(result.text, "all good");
			assert.equal(result.error, null);
			assert.equal(result.tokens, 48);
			assert.equal(result.costUsd, 0.75);
		}
		assert.equal(readEvents("pi", [assistant([text])]).text, "checking");
	});
});

describe("no answer", () => {
	it("fails every empty streaming answer and preserves measured usage", () => {
		const events: Record<HarnessId, unknown> = {
			claude: { type: "result", result: "  ", usage: { total_tokens: 16 } },
			codex: { type: "turn.completed", usage: { total_tokens: 16 } },
			dsh: { type: "status", phase: "step_end", usage: { totalTokens: 16 } },
			mcode: { type: "exec.completed", result: { status: "succeeded", output: "", usage: { totalTokens: 16 } } },
			opencode: { type: "step_finish", part: { tokens: { total: 16 } } },
			pi: assistant([], "stop"),
		};
		for (const harness of HARNESSES) {
			const result = readEvents(harness, [events[harness]], "missing credentials\n");
			assert.equal(result.ok, false, harness);
			assert.equal(result.text, null, harness);
			assert.equal(result.error, "missing credentials", harness);
			assert.equal(result.tokens, 16, harness);
		}
	});

	it("keeps ordinary answer streams from other harnesses, including structured replies and stderr warnings", () => {
		const answer = '{"type":"review","error":false}';
		const events = {
			claude: {
				type: "stream_event",
				event: { type: "content_block_delta", delta: { type: "text_delta", text: answer } },
			},
			codex: { type: "item.completed", item: { type: "agent_message", text: answer } },
			dsh: { type: "text", text: answer },
			mcode: { type: "item.updated", item: { type: "agent_message", contentDelta: answer } },
			opencode: { type: "text", part: { text: answer } },
			pi: assistant([{ type: "text", text: answer }], "stop"),
		};
		for (const harness of HARNESSES) {
			const result = readEvents(harness, [events[harness]], "warning");
			assert.equal(result.ok, true, harness);
			assert.equal(result.text, answer, harness);
			assert.equal(result.error, null, harness);
		}
	});

	it("rejects whitespace on every fallback path without treating valid JSON answers as errors", () => {
		const claude = parseClaude('{"result":" ","total_cost_usd":0.2,"usage":{"output_tokens":3}}', "", 0);
		assert.equal(claude.costUsd, 0.2);
		assert.equal(claude.tokens, 3);
		for (const result of [
			claude,
			parsePlain("\n", "", 0),
			parseCodex("", "", 0, "  "),
			parseOpencode('{"type":"text","part":{"text":" "}}', "", 0),
		]) {
			assert.equal(result.ok, false);
			assert.equal(result.text, null);
			assert.ok(result.error);
		}
		const answer = '{"type":"review","error":false}';
		assert.equal(parsePlain(answer, "warning", 0).text, answer);
		assert.equal(parseCodex("", "warning", 0, answer).text, answer);
	});

	it("fails silent zero-exit binaries but honors a real Codex -o answer with usage-only events", async () => {
		const cwd = mkdtempSync(join(tmpdir(), "agent-room-empty-"));
		const previousPath = process.env.PATH;
		try {
			process.env.PATH = cwd;
			for (const harness of HARNESSES) {
				writeFileSync(join(cwd, harness), "#!/bin/sh\nprintf '  \\n'\n", { mode: 0o755 });
				const result = await startRun({ harness, cwd, prompt: "test" }).done;
				assert.equal(result.exitCode, 0, harness);
				assert.equal(result.ok, false, harness);
				assert.equal(result.text, null, harness);
				assert.match(result.error ?? "", /no final answer/i, harness);
				assert.equal(result.tokens, undefined, harness);
			}
			writeFileSync(
				join(cwd, "codex"),
				`#!/bin/sh
while [ "$#" -gt 0 ]; do if [ "$1" = "-o" ]; then printf 'done' > "$2"; break; fi; shift; done
printf '%s' '{"type":"turn.completed","usage":{"total_tokens":9}}'`,
			);
			const result = await startRun({ harness: "codex", cwd, prompt: "test" }).done;
			assert.equal(result.text, "done");
			assert.equal(result.ok, true);
			assert.equal(result.tokens, 9);
		} finally {
			if (previousPath === undefined) delete process.env.PATH;
			else process.env.PATH = previousPath;
			rmSync(cwd, { recursive: true, force: true });
		}
	});
});

it("uses planning restrictions for format repairs without changing ordinary review/final requests", () => {
	for (const harness of HARNESSES) {
		const req = { harness, cwd: "/work", prompt: "fix", write: true, model: "chosen" };
		for (const phase of ["review", "final"] as const) {
			assert.deepEqual(
				buildInvocation({ ...req, phase, repair: true }, "/run"),
				buildInvocation({ ...req, phase: "plan" }, "/run"),
				harness,
			);
			assert.deepEqual(
				buildInvocation({ ...req, phase, repair: false }, "/run"),
				buildInvocation(req, "/run"),
				harness,
			);
		}
	}
});
