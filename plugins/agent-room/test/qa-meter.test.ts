import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import { createTranslator, HARNESSES, type HarnessId, parseClaude, startRun } from "../runner.ts";
import server, { setRunner } from "../server.ts";

// Exercise the real line decoder, including partial events, CRLF, junk and a final unterminated line.
function replay(harness: HarnessId, events: unknown[], width = 37, exitCode = 0) {
	const translator = createTranslator(harness, () => {});
	const data = `warning\n{broken\n[]\nnull\n\n${events.map((event) => JSON.stringify(event)).join("\r\n")}`;
	for (let i = 0; i < data.length; i += width) translator.feed(data.slice(i, i + width));
	const result = translator.finalize(exitCode, "");
	assert.ok(result);
	assert.deepEqual(translator.finalize(exitCode, ""), result);
	return result;
}

function record(harness: HarnessId, id: string | number | undefined, tokens: unknown, read?: unknown, cost?: unknown) {
	switch (harness) {
		case "claude":
			return {
				type: "result",
				result: "💬",
				usage: { total_tokens: tokens, cache_read_input_tokens: read },
				total_cost_usd: cost,
			};
		case "codex":
			return { type: "turn.completed", turn_id: id, usage: { total_tokens: tokens, cached_input_tokens: read } };
		case "dsh":
			return {
				type: "status",
				phase: "step_end",
				stepId: id,
				usage: { totalTokens: tokens, cacheReadTokens: read },
			};
		case "mcode":
			return { type: "turn.completed", turnId: id, usage: { totalTokens: tokens, cacheReadTokens: read } };
		case "opencode":
			return { type: "step_finish", part: { id, tokens: { total: tokens, cache: { read } }, cost } };
		case "pi":
			return {
				type: "message_end",
				message: {
					role: "assistant",
					responseId: id,
					content: "💬",
					usage: { totalTokens: tokens, cacheRead: read, cost: { total: cost } },
				},
			};
	}
}

function answer(harness: HarnessId, text: string) {
	switch (harness) {
		case "claude":
			return { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } };
		case "codex":
			return { type: "item.completed", item: { type: "agent_message", text } };
		case "dsh":
			return { type: "text", text };
		case "mcode":
			return { type: "item.updated", item: { type: "agent_message", contentDelta: text } };
		case "opencode":
			return { type: "text", part: { text } };
		case "pi":
			return { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } };
	}
}

// Only the stand-in is on PATH. Even the harness scratch directories stay inside the fixture.
let cwd: string;
before(() => {
	cwd = mkdtempSync(join(process.cwd(), ".qa-meter-"));
	writeFileSync(join(cwd, "stub"), '#!/bin/sh\n/bin/cat data\nread -r code < status\nexit "$code"\n', { mode: 0o755 });
	for (const harness of HARNESSES) symlinkSync("stub", join(cwd, harness));
});
after(() => rmSync(cwd, { recursive: true, force: true }));

async function run(harness: HarnessId, events: unknown[], exitCode = 0) {
	const { PATH, TMPDIR } = process.env;
	try {
		process.env.PATH = cwd;
		process.env.TMPDIR = cwd;
		const output = events.map((event) => JSON.stringify(event)).join("\n");
		writeFileSync(join(cwd, "data"), output);
		writeFileSync(join(cwd, "status"), `${exitCode}\n`);
		return await startRun({ harness, cwd, prompt: "ping" }).done;
	} finally {
		if (PATH === undefined) delete process.env.PATH;
		else process.env.PATH = PATH;
		if (TMPDIR === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = TMPDIR;
	}
}

for (const harness of HARNESSES) {
	describe(`${harness} meter`, () => {
		const hasCost = ["claude", "opencode", "pi"].includes(harness);
		it("keeps a measured zero distinct from an absent counter, even on failure", async () => {
			const result = await run(harness, [answer(harness, "progress"), record(harness, "x", 0, 0, 0)], 2);
			assert.equal(result.ok, false);
			assert.equal(result.tokens, 0);
			assert.equal(result.cacheReadTokens, 0);
			assert.equal(result.costUsd, hasCost ? 0 : undefined);
			assert.ok(!result.estimated);
		});

		it("retains a completed bill on nonzero exit across single-character input chunks", () => {
			const result = replay(harness, [record(harness, "x", 72, 51, 0.125)], 1, 1);
			assert.equal(result.ok, false);
			assert.equal(result.tokens, 72);
			assert.equal(result.cacheReadTokens, 51);
			assert.equal(result.costUsd, hasCost ? 0.125 : undefined);
		});

		it("does not coerce invalid token buckets into measured usage", () => {
			for (const n of [-1, 0.5, "7", null, false, {}, [], Number.MAX_SAFE_INTEGER + 1]) {
				const result = replay(harness, [record(harness, "x", n, n)]);
				assert.equal(result.tokens, undefined);
				assert.equal(result.cacheReadTokens, undefined);
			}
		});

		it("keeps cache reads a subset even with inconsistent counters", () => {
			const result = replay(harness, [record(harness, "x", 6, 8)]);
			assert.equal(result.tokens, 6);
			assert.equal(result.cacheReadTokens, 6);
		});

		it("estimates dialogue but not JSON framing, unknown events or invalid counters", async () => {
			const result = await run(harness, [
				{ type: "metadata", payload: "x".repeat(4096) },
				answer(harness, "回答💬"),
				record(harness, "x", -1, "20"),
			]);
			assert.equal(result.tokens, 2);
			assert.equal(result.estimated, true);
			assert.equal(result.cacheReadTokens, undefined);
		});

		it("does not charge the prompt for a blank preview followed by failure", async () => {
			const result = await run(harness, [answer(harness, " \t \n")], 1);
			assert.equal(result.ok, false);
			assert.equal(result.tokens, undefined);
			assert.equal(result.estimated, undefined);
		});

		it("handles long batches and delayed replays without counting the same identity twice", () => {
			const events: unknown[] = [];
			let tokens = 0;
			let cached = 0;
			let cost = 0;
			for (let i = 0; i < 1024; i++) {
				const read = i % 31;
				const total = read + (i % 13) + 1;
				tokens += total;
				cached += read;
				cost += 0.125;
				// Claude reports a run snapshot, the other five report individual charges.
				const event =
					harness === "claude" ? record(harness, i, tokens, cached, cost) : record(harness, i, total, read, 0.125);
				events.push(event);
				if (i % 5 === 0) events.push(event);
				if (i % 29 === 0 && harness !== "claude") events.push(events[0]);
			}
			const result = replay(harness, events, 509);
			assert.equal(result.tokens, tokens);
			assert.equal(result.cacheReadTokens, cached);
			assert.equal(result.costUsd, hasCost ? cost : undefined);
		});

		if (harness !== "claude") {
			it("bills equal counters on distinct turns; anonymous records cannot prove a replay", () => {
				const result = replay(
					harness,
					["a", "b", "b", undefined, undefined, "", ""].map((id) => record(harness, id, 10, 4, 0.25)),
				);
				assert.equal(result.tokens, 60);
				assert.equal(result.cacheReadTokens, 24);
				assert.equal(result.costUsd, hasCost ? 1.5 : undefined);
			});

			it("never emits an unsafe integer when cumulative counters overflow", () => {
				const result = replay(harness, [
					record(harness, "a", 12, 7),
					record(harness, "b", Number.MAX_SAFE_INTEGER, 2),
				]);
				assert.equal(result.tokens, 12);
				assert.equal(result.cacheReadTokens, 7);
				assert.equal(result.estimated, true);
			});
		}

		if (hasCost) {
			it("rejects negative or nonfinite charges without discarding token counts", () => {
				for (const cost of [-1, -0.1, "0.01", null, "overflow"]) {
					const translator = createTranslator(harness, () => {});
					translator.feed(JSON.stringify(record(harness, "a", 15, 6, cost)).replace('"overflow"', "1e400"));
					const result = translator.finalize(0, "");
					assert.equal(result?.tokens, 15);
					assert.equal(result?.costUsd, undefined);
				}
			});
		}
	});
}

it("Claude: plain fallback validates dollar amounts and disjoint sums too", () => {
	for (const cost of ["-0.2", "1e500"]) {
		const result = parseClaude(
			`warning\n{"result":"ok","total_cost_usd":${cost},"usage":{"input_tokens":9007199254740991,"output_tokens":1}}`,
			"",
			0,
		);
		assert.equal(result.costUsd, undefined);
		assert.equal(result.tokens, undefined);
	}
});

it("Claude: a result without counters cannot erase the last measured run snapshot", () => {
	const result = replay("claude", [record("claude", 1, 70, 40, 0.3), { type: "result", result: "final", usage: {} }]);
	assert.equal(result.tokens, 70);
	assert.equal(result.cacheReadTokens, 40);
	assert.equal(result.costUsd, 0.3);
});

it("Codex: cached input cannot include output tokens", () => {
	const result = replay("codex", [
		{ type: "turn.completed", usage: { input_tokens: 6, output_tokens: 10, cached_input_tokens: 13 } },
	]);
	assert.equal(result.tokens, 16);
	assert.equal(result.cacheReadTokens, 6);
});

it("dsh: ignores status previews and final aggregates while counting disjoint reads and writes", () => {
	const usage = { input: 3, output: 8, cacheRead: 11, cacheWrite: 13, reasoningTokens: 4 };
	const result = replay("dsh", [
		{ type: "status", phase: "step_start", usage },
		{ type: "status", phase: "step_end", usage },
		{ type: "final", text: "ok", usage },
	]);
	assert.equal(result.tokens, 35);
	assert.equal(result.cacheReadTokens, 11);
});

it("mcode: a repeated exec summary is never added to turns, regardless of order", () => {
	const turn = {
		type: "turn.completed",
		usageTotalIncludesCacheRead: false,
		usage: { totalTokens: 12, cacheReadTokens: 25 },
	};
	const summary = {
		type: "exec.completed",
		result: { output: "ok", usage: { totalTokens: 37, cacheReadTokens: 25 }, usageIncomplete: true },
	};
	for (const events of [
		[summary, turn, summary],
		[turn, summary],
		[summary, summary],
	]) {
		const result = replay("mcode", events);
		assert.equal(result.tokens, 37);
		assert.equal(result.cacheReadTokens, 25);
		assert.equal(result.estimated, true);
	}
});

it("mcode: a matching exec summary can supply cache reads omitted from turns", () => {
	const result = replay("mcode", [
		record("mcode", "t", 15),
		{ type: "exec.completed", result: { usage: { totalTokens: 15, cacheReadTokens: 12 } } },
	]);
	assert.equal(result.tokens, 15);
	assert.equal(result.cacheReadTokens, 12);
});

it("OpenCode: a cost-only replay neither loses tokens nor debits twice", () => {
	const result = replay("opencode", [
		record("opencode", "p", undefined, undefined, 0.5),
		record("opencode", "p", 50, 30, 0.5),
		record("opencode", "q", 10, 3),
		record("opencode", "q", 10, 3, 0.25),
	]);
	assert.equal(result.tokens, 60);
	assert.equal(result.cacheReadTokens, 33);
	assert.equal(result.costUsd, 0.75);
});

it("Pi: charges only assistant completions once even inside a summary-only stream", () => {
	const first = {
		role: "assistant",
		responseId: "one",
		usage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 10, cacheWriteTokens: 3, cost: { total: 0.25 } },
	};
	const second = { ...first, responseId: "two", content: "done" };
	const summary = {
		type: "agent_end",
		messages: [first, first, { ...first, role: "toolResult", responseId: "tool" }, second],
	};
	const result = replay("pi", [summary, summary]);
	assert.equal(result.tokens, 40);
	assert.equal(result.cacheReadTokens, 20);
	assert.equal(result.costUsd, 0.5);
});

it("empty reasoning markers are UI, not evidence to bill a prompt", async () => {
	const claude = await run(
		"claude",
		[{ type: "stream_event", event: { type: "content_block_start", content_block: { type: "thinking" } } }],
		1,
	);
	const mcode = await run("mcode", [{ type: "item.started", item: { type: "reasoning", contentDelta: "" } }], 1);
	const dsh = await run("dsh", [{ type: "thinking", text: "    " }], 1);
	const codex = await run("codex", [{ type: "item.completed", item: { type: "reasoning", text: " \n" } }], 1);
	for (const result of [claude, mcode, dsh, codex]) assert.equal(result.tokens, undefined, result.harness);
});

it("mcode: an overflowing legacy total is not a measured cache-only turn", () => {
	const result = replay("mcode", [
		{
			type: "turn.completed",
			usageTotalIncludesCacheRead: false,
			usage: { totalTokens: Number.MAX_SAFE_INTEGER, cacheReadTokens: 3 },
		},
	]);
	assert.equal(result.tokens, undefined);
	assert.equal(result.cacheReadTokens, undefined);
});

it("keeps replay identities local to each invocation in the real six-harness turn ledger", async () => {
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	const members = HARNESSES.map(
		(harness, i): RoomMember => ({
			id: harness,
			harness,
			role: harness,
			lead: i === 0,
			model: "",
			instruction: "",
			status: "queued",
			output: "",
			error: "",
			durationMs: 0,
			write: false,
			tokens: 0,
			costUsd: 0,
		}),
	);
	const plan = JSON.stringify({
		direct: false,
		review: true,
		assignments: members.slice(1).map((m, i) => ({ member: String(i + 2), task: `检查 ${m.role}` })),
	});
	setRunner(({ harness, phase }) => {
		const charge = record(harness, "repeat", 30, 21, 0.125);
		const event =
			harness === "claude"
				? { ...charge, result: phase === "plan" ? plan : '{"action":"final","final":"汇总结果"}' }
				: charge;
		const result = replay(harness, [answer(harness, "检查完毕"), event, event]);
		return { done: Promise.resolve({ ...result, harness, model: null, durationMs: 1, exitCode: 0 }), stop() {} };
	});
	try {
		const person = await k.person("QA");
		const room = await k.thingIn(k.pi);
		await k.role(k.pi, room, { kind: "person", person: person.person }, "participant");
		await k.holding(person, k.pi, room, async (ref, ctx) => {
			await ref.configure!({ task: "分工检查", members, cwd }, ctx);
			await ref.start!(ctx);
			await until(ref.status!, (s) => s === "done", within("six-harness run", ctx));
			await ref.followUp!({ memberId: "pi", message: "复查" }, ctx);
			await until(ref.status!, (s) => s === "done", within("direct follow-up", ctx));
			const turns = ref.chat!.value.filter((e) => e.kind === "user").map((e) => e.calls ?? []);
			assert.deepEqual(
				turns.map((turn) => turn.length),
				[7, 1],
			);
			assert.equal(turns[1][0].memberId, "pi");
			for (const call of turns.flat()) {
				assert.equal(call.tokens, 30);
				assert.equal(call.cacheReadTokens, 21);
				assert.equal(call.costUsd, ["pi", "claude", "opencode"].includes(call.harness) ? 0.125 : undefined);
				assert.equal(call.estimated, false);
			}
			assert.deepEqual(
				ref.members!.value.map((m) => m.tokens),
				[60, 30, 30, 30, 30, 60],
			);
			assert.deepEqual(
				ref.members!.value.map((m) => m.costUsd),
				[0.25, 0, 0, 0, 0.125, 0.25],
			);
		});
	} finally {
		await k.close();
		setRunner(startRun);
	}
});
