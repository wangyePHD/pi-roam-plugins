// The external harness layer: each of the six coding-agent CLIs as a headless run — how it is started (no shell,
// prompt on stdin, detached so a stop kills its process group), how its output is read, and how a run ends (done,
// stopped, timed out). A port of `~/.local/bin/harness-run` to Node's child_process.

import { type ChildProcess, spawn } from "node:child_process";
import {
	closeSync,
	constants,
	fstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { type Activity, toolActivity } from "./activity.ts";

export const HARNESSES = ["claude", "codex", "dsh", "mcode", "opencode", "pi"] as const;
export type HarnessId = (typeof HARNESSES)[number];

export interface RunRequest {
	harness: HarnessId;
	prompt: string;
	cwd: string;
	model?: string;
	effort?: string;
	write?: boolean;
	/** Workers omit this field. */
	phase?: "plan" | "review" | "final";
	/** Format-only repair: keep the original phase, but use the same restrictions as planning. */
	repair?: boolean;
	timeoutSec?: number;
}

export interface RunResult {
	ok: boolean;
	harness: HarnessId;
	model: string | null;
	text: string | null;
	error: string | null;
	exitCode: number | null;
	durationMs: number;
	costUsd?: number;
	/** Total processed tokens, including cache reads and writes. */
	tokens?: number;
	/** The cache-hit subset of tokens, when reported. */
	cacheReadTokens?: number;
	/** True when usage had to be estimated rather than measured. */
	estimated?: boolean;
}

export interface RunHandle {
	readonly done: Promise<RunResult>;
	stop(): void;
}

/** What `buildInvocation` answers: the argument list, the stdin, and any files to write before the run. */
export type Invocation = {
	args: string[];
	stdin: string;
	files?: { path: string; content: string }[];
};

function blank(value: string | undefined): boolean {
	return value === undefined || value.trim() === "";
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The deepseek-official patch dsh's headless profile reads its model from (`model` null: deepseek-flash). */
export function dshPatch(model: string | null): string {
	const name = model ?? "deepseek-flash";
	// Keep ordinary model ids readable; quote YAML syntax and implicit scalars as strings.
	const plain = /^[a-z][\w./-]*$/i.test(name) && !/^(?:y|n|yes|no|on|off|true|false|null)$/i.test(name);
	return `- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: ${plain ? name : JSON.stringify(name)}\n`;
}

/**
 * The command line a run starts with, the text sent on stdin, and (for dsh) files written first. A blank model or
 * effort is the harness's own default. `timeoutSec` bounds the run (mcode is told five seconds less, at least ten).
 */
export function buildInvocation(req: RunRequest, runDir: string, timeoutSec = 600): Invocation {
	const model = blank(req.model) ? undefined : req.model;
	const effort = blank(req.effort) ? undefined : req.effort;
	const restricted = req.phase === "plan" || req.repair === true;
	const write = !restricted && req.write === true;
	switch (req.harness) {
		case "claude": {
			const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
			if (model !== undefined) args.push("--model", model);
			if (effort !== undefined) args.push("--effort", effort);
			if (restricted) args.push("--tools", "", "--strict-mcp-config");
			if (write) args.push("--dangerously-skip-permissions");
			return { args, stdin: req.prompt };
		}
		case "codex": {
			const args = ["exec", "--skip-git-repo-check", "--json", "-o", join(runDir, "last-message.txt")];
			if (model !== undefined) args.push("-m", model);
			if (effort !== undefined) args.push("-c", `model_reasoning_effort=${JSON.stringify(effort)}`);
			if (write) args.push("-s", "workspace-write", "-c", 'approval_policy="never"');
			return { args, stdin: req.prompt };
		}
		case "dsh": {
			const args = ["--profile", "headless", "--patch", join(runDir, "dsh-patch.yml"), "--json"];
			if (write) args.push("--approval-policy", "never", "--permission-mode", "workspace-write");
			args.push("-");
			return {
				args,
				stdin: req.prompt,
				files: [{ path: join(runDir, "dsh-patch.yml"), content: dshPatch(model ?? null) }],
			};
		}
		case "mcode": {
			const timeout = Math.max(10, timeoutSec - 5);
			const args = [
				"exec",
				"--output-format",
				"stream-json",
				"--cwd",
				req.cwd,
				"--timeout",
				`${timeout}s`,
				"--permission",
				write ? "full" : "smart",
			];
			if (model !== undefined) args.push("--model", model.includes("/") ? model : `minimax/${model}`);
			if (effort !== undefined) args.push("--effort", effort);
			args.push("--input", "-");
			return { args, stdin: req.prompt };
		}
		case "opencode": {
			const args = ["run", "--format", "json"];
			if (model !== undefined) args.push("-m", model);
			if (write) args.push("--auto");
			args.push("--", req.prompt);
			return { args, stdin: "" };
		}
		case "pi": {
			const args = ["-p", "--mode", "json", "--no-session"];
			if (model !== undefined) args.push("--model", model);
			if (effort !== undefined) args.push("--thinking", effort);
			if (restricted) args.push("--no-tools", "--no-mcp");
			if (write) args.push("--approve");
			return { args, stdin: req.prompt };
		}
	}
}

/** An error message cut to 600 characters plus an ellipsis, for a run's `error`. */
export function short(text: string): string {
	return text.length <= 600 ? text : `${text.slice(0, 600)}…`;
}

/** A parser's answer: what `startRun` merges into a `RunResult`. */
type Parsed = Pick<RunResult, "ok" | "text" | "error" | "costUsd" | "tokens" | "cacheReadTokens" | "estimated">;

type Usage = Pick<Parsed, "tokens" | "cacheReadTokens" | "estimated">;

function count(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function usd(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Sum disjoint buckets only when the CLI didn't give a total. An empty usage object isn't a measured zero. */
function usageOf(total: unknown, read: unknown, ...buckets: unknown[]): Usage {
	const parts = buckets.map(count);
	const tokens =
		count(total) ??
		(parts.some((v) => v !== undefined) ? count(parts.reduce<number>((n, v) => n + (v ?? 0), 0)) : undefined);
	if (tokens === undefined) return {};
	const cached = count(read);
	return cached === undefined ? { tokens } : { tokens, cacheReadTokens: Math.min(cached, tokens) };
}

function claudeUsage(value: unknown): Usage {
	const usage = asObject(value);
	if (!usage) return {};
	// Anthropic input excludes cache hits and writes. The result already covers all model calls.
	return usageOf(
		usage.total_tokens,
		usage.cache_read_input_tokens,
		usage.input_tokens,
		usage.output_tokens,
		usage.cache_read_input_tokens,
		usage.cache_creation_input_tokens,
	);
}

/** dsh, mcode and pi expose disjoint input/cache buckets. Reasoning is a subset of output. */
function messageUsage(usage: Record<string, unknown>, totalIncludesRead = true): Usage {
	const read = usage.cacheReadTokens ?? usage.cacheRead;
	const total = count(usage.totalTokens);
	if (total !== undefined && !totalIncludesRead) return usageOf(total + (count(read) ?? 0), read);
	return usageOf(
		total,
		read,
		usage.inputTokens ?? usage.input,
		usage.outputTokens ?? usage.output,
		read,
		usage.cacheWriteTokens ?? usage.cacheWrite,
	);
}

/** A zero exit code is necessary but not sufficient: a run must deliver an actual answer. */
function answerOutcome(
	text: string | null,
	stderr: string,
	exitCode: number | null,
	failure: string | null = null,
): Parsed {
	const answer = text?.trim() ? text : null;
	if (failure === null && exitCode === 0 && answer !== null) return { ok: true, text: answer, error: null };
	let error = failure?.trim() || stderr.trim();
	if (!error) {
		if (exitCode === null) error = "the process was killed";
		else if (exitCode !== 0) error = `exit code ${exitCode}`;
		else error = failure === null ? "no final answer text" : "the harness reported a failure";
	}
	return { ok: false, text: answer, error };
}

/** claude: one JSON object on stdout (`result`, `is_error`, `total_cost_usd`), possibly after warning lines. */
export function parseClaude(stdout: string, stderr: string, exitCode: number | null): Parsed {
	const open = stdout.indexOf("{");
	const close = stdout.lastIndexOf("}");
	if (open !== -1 && close > open) {
		try {
			const parsed: unknown = JSON.parse(stdout.slice(open, close + 1));
			if (parsed !== null && typeof parsed === "object") {
				const object = parsed as {
					result?: unknown;
					is_error?: unknown;
					subtype?: unknown;
					total_cost_usd?: unknown;
					usage?: unknown;
				};
				const usage = claudeUsage(object.usage);
				const text = typeof object.result === "string" ? object.result : null;
				const cost = usd(object.total_cost_usd);
				const failure = object.is_error === true ? text?.trim() || str(object.subtype) || "unknown error" : null;
				return {
					...answerOutcome(text, stderr, exitCode, failure),
					...usage,
					...(cost === undefined ? {} : { costUsd: cost }),
				};
			}
		} catch {
			// Not JSON after all: fall through to the plain path.
		}
	}
	return plainOutcome(stdout, stderr, exitCode);
}

/** codex: the `last-message.txt` file is the answer (stdout the fallback); a failed run's error is stdout's tail. */
export function parseCodex(
	stdout: string,
	stderr: string,
	exitCode: number | null,
	lastMessage: string | null,
): Parsed {
	const last = (lastMessage ?? "").trim();
	const out = stdout.trim();
	if (exitCode !== 0 && out !== "") return { ok: false, text: out, error: short(out) };
	return answerOutcome(exitCode === 0 ? last || out : null, stderr, exitCode);
}

/** opencode: JSONL on stdout; `type:"text"` parts in order make the answer, an `error` event fails the run. */
export function parseOpencode(stdout: string, stderr: string, exitCode: number | null): Parsed {
	let text = "";
	let error: string | null = null;
	for (const line of stdout.split("\n")) {
		const trimmed = line.trim();
		if (trimmed === "") continue;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			continue;
		}
		if (parsed === null || typeof parsed !== "object") continue;
		const object = parsed as { type?: unknown; part?: { text?: unknown }; error?: unknown };
		if (object.type === "text") {
			if (typeof object.part?.text === "string") text += object.part.text;
		} else if (object.type === "error" && typeof object.error === "string" && error === null) {
			error = object.error;
		}
	}
	if (error !== null) return { ok: false, text: null, error };
	if (text !== "") return answerOutcome(text, stderr, exitCode);
	const err = stderr.trim();
	if (err !== "") return { ok: false, text: null, error: err };
	return exitCode === null
		? { ok: false, text: null, error: "the process was killed" }
		: { ok: false, text: null, error: `exit code ${exitCode}` };
}

/** A plain harness (dsh, mcode, pi): stdout trimmed is the answer; a failure's error is stderr or stdout's tail. */
export function parsePlain(stdout: string, stderr: string, exitCode: number | null): Parsed {
	return plainOutcome(stdout, stderr, exitCode);
}

function plainOutcome(stdout: string, stderr: string, exitCode: number | null): Parsed {
	const out = stdout.trim();
	if (exitCode !== 0 && !stderr.trim() && out !== "") return { ok: false, text: out, error: short(out) };
	return answerOutcome(exitCode === 0 ? out : null, stderr, exitCode);
}

// Bound individual answers and unfinished lines, not the total volume of a long JSONL session.
// Never silently truncate a plan or answer: that could turn incomplete output into a successful run.
const MAX_CAPTURE = 8 * 1024 * 1024;
const MAX_DIAGNOSTIC = 64 * 1024;
function appendOutput(previous: string, addition: string): string {
	if (previous.length + addition.length > MAX_CAPTURE) throw new Error("harness output exceeded limit");
	return previous + addition;
}

/** A translator of one harness's streaming stdout (JSONL) into readable progress text and a final outcome. */
export interface Translator {
	/** Whether any streaming event was recognized (else: fall back to the plain parsers). */
	readonly handled: boolean;
	/** Feeds raw stdout text; complete lines become progress text through `emit` (and the answer text is collected). */
	feed(chunk: string): void;
	/** The run's outcome once the process closed, or null when no event was recognized. */
	finalize(exitCode: number | null, stderr: string, lastMessage?: string | null): Parsed | null;
}

function asObject(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
function str(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}
function brief(value: unknown, max = 160): string {
	let text = typeof value === "string" ? value : JSON.stringify(value ?? "");
	if (text === undefined) text = "";
	text = text.replace(/\s+/g, " ").trim();
	return text.length <= max ? text : `${text.slice(0, max)}…`;
}
function toolLabel(name: string, input: unknown): string {
	const obj = asObject(input);
	if (obj !== null) {
		const command = str(obj.command) ?? str(obj.cmd);
		if (command !== undefined) return `${name}：${brief(command)}`;
		const file = str(obj.file_path) ?? str(obj.filePath) ?? str(obj.path);
		if (file !== undefined) return `${name}：${brief(file)}`;
		const desc = str(obj.description);
		if (desc !== undefined) return `${name}：${brief(desc)}`;
	}
	return name;
}

/**
 * Builds the streaming translator of `harness`: its JSONL events become readable progress text (`emit`) and a final
 * `Parsed` answer (`finalize`): the streamed answer text, tool use and tool output. The optional second argument
 * to `emit` excludes presentation-only characters from usage estimates.
 */
export function createTranslator(
	harness: HarnessId,
	emit: (text: string, source?: string) => void,
	signal?: (kind: Activity) => void,
): Translator {
	let pending = "";
	let handled = false;
	let streamed = "";
	let finalText: string | undefined;
	let failure: string | null = null;
	let codexRetry: string | null = null;
	// Standalone text events are supported, but an explicitly opened stream needs its closing event.
	let waitingFor: string | undefined;
	let costUsd: number | undefined;
	let totals: Usage = {};
	let execSummary: Usage = {};
	// Replayed completions can fill in missing fields. Equal usage alone is not an identity:
	// independent calls (including retries) may have the exact same counters and cost.
	const billed = new Map<string | number, Usage & { costUsd?: number }>();
	function charge(id: unknown, usage: Usage, amount?: unknown): void {
		const key = typeof id === "string" && id.trim() ? id : count(id);
		const entry = key === undefined ? {} : (billed.get(key) ?? {});
		if (usage.tokens !== undefined && entry.tokens === undefined) {
			const next = count((totals.tokens ?? 0) + usage.tokens);
			if (next === undefined) totals.estimated = true;
			else {
				totals.tokens = next;
				entry.tokens = usage.tokens;
			}
		}
		if (usage.cacheReadTokens !== undefined && entry.tokens !== undefined && entry.cacheReadTokens === undefined) {
			entry.cacheReadTokens = Math.min(usage.cacheReadTokens, entry.tokens);
			totals.cacheReadTokens = (totals.cacheReadTokens ?? 0) + entry.cacheReadTokens;
		}
		const cost = usd(amount);
		if (cost !== undefined && entry.costUsd === undefined) {
			costUsd = usd((costUsd ?? 0) + cost) ?? costUsd;
			entry.costUsd = cost;
		}
		if (key !== undefined) billed.set(key, entry);
	}
	// claude: content blocks by index; mcode: message ids that streamed deltas.
	const blocks = new Map<number, { type: string; name?: string; json?: string }>();
	const messageIds = new Set<string>();
	function discardAnswer(): void {
		streamed = "";
		finalText = undefined;
	}
	function begin(end: string): void {
		handled = true;
		discardAnswer();
		failure = null;
		blocks.clear();
		messageIds.clear();
		waitingFor = end;
	}
	function emitAnswer(text: string): void {
		if (text === "") return;
		signal?.("compose");
		streamed = appendOutput(streamed, text);
		emit(text);
	}
	// Pi can retry after errors and do several tool turns. Only the last assistant message can
	// answer; replace even an earlier nonempty reply, but bill every completed message once.
	let piMessagesSeen = 0;
	function piAssistant(message: Record<string, unknown>): void {
		piMessagesSeen++;
		const usage = asObject(message.usage);
		if (usage) {
			charge(message.responseId ?? message.id, messageUsage(usage), asObject(usage.cost)?.total);
		}
		piAnswer(message);
	}
	function piAnswer(message: Record<string, unknown>): void {
		const content = Array.isArray(message.content) ? message.content.map(asObject) : [];
		const reason = str(message.stopReason);
		const detail = str(message.errorMessage)?.trim();
		const tool = content.some((block) => block?.type === "toolCall");
		finalText = "";
		if (reason && ["error", "aborted", "pending", "deferred", "length", "toolUse"].includes(reason)) {
			failure = `pi stopReason: ${reason}${detail ? `: ${detail}` : ""}`;
		} else if (tool || detail) {
			failure = detail || "pi ended with a tool call and no final answer";
		} else {
			failure = null;
			finalText =
				str(message.content) ?? content.map((block) => (block?.type === "text" ? str(block.text) : "")).join("");
		}
	}
	function line(raw: string): void {
		const trimmed = raw.trim();
		if (trimmed === "") return;
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			// A torn JSONL record must not become a plain answer, or leave a draft as the answer.
			if (trimmed.startsWith("{") && (/"type"\s*:/.test(trimmed) || (handled && !trimmed.endsWith("}")))) {
				handled = true;
				discardAnswer();
			}
			return;
		}
		const o = asObject(parsed);
		if (o === null) return;
		const type = str(o.type) ?? "";
		if (type === waitingFor) waitingFor = undefined;
		if (type === "error" && harness !== "pi") {
			handled = true;
			discardAnswer();
			const detail = str(o.message) || str(asObject(o.error)?.message) || brief(o.error ?? o);
			// Codex announces transient disconnects here; turn.failed is the terminal failure.
			if (harness === "codex") {
				signal?.("retry");
				codexRetry = detail;
			} else failure = detail;
			return;
		}
		switch (harness) {
			case "claude": {
				if (type === "system" || type === "assistant" || type === "stream_event") handled = true;
				if (type === "system" && o.subtype === "init") begin("result");
				if (type === "stream_event") {
					const ev = asObject(o.event);
					if (ev === null) return;
					const et = str(ev.type) ?? "";
					const idx = typeof ev.index === "number" ? ev.index : 0;
					if (et === "error") {
						discardAnswer();
						failure = str(asObject(ev.error)?.message) || brief(ev.error ?? ev);
					} else if (et === "message_delta") {
						const stop = str(asObject(ev.delta)?.stop_reason);
						if (stop === "tool_use") discardAnswer();
						else if (stop === "max_tokens" || stop === "model_context_window_exceeded") {
							discardAnswer();
							failure = `claude ended: ${stop}`;
						}
					} else if (et === "content_block_start") {
						const cb = asObject(ev.content_block);
						const ct = str(cb?.type) ?? "";
						if (ct === "thinking") {
							signal?.("think");
							blocks.set(idx, { type: "thinking" });
							emit("\n💭 ", "");
						} else if (ct === "text") {
							blocks.set(idx, { type: "text" });
							if (streamed !== "") emit("\n\n", "");
						} else if (ct === "tool_use") {
							signal?.(toolActivity(str(cb?.name) ?? ""));
							discardAnswer();
							blocks.set(idx, { type: "tool_use", name: str(cb?.name) ?? "工具", json: "" });
						}
					} else if (et === "content_block_delta") {
						const d = asObject(ev.delta);
						const dt = str(d?.type) ?? "";
						if (dt === "text_delta") emitAnswer(str(d?.text) ?? "");
						else if (dt === "thinking_delta") emit(str(d?.thinking) ?? "");
						else if (dt === "input_json_delta") {
							const b = blocks.get(idx);
							if (b !== undefined) b.json = appendOutput(b.json ?? "", str(d?.partial_json) ?? "");
						}
					} else if (et === "content_block_stop") {
						const b = blocks.get(idx);
						blocks.delete(idx);
						if (b?.type === "tool_use") {
							let input: unknown;
							try {
								input = JSON.parse(b.json === "" || b.json === undefined ? "{}" : b.json);
							} catch {
								input = undefined;
							}
							emit(`\n🔧 ${toolLabel(b.name ?? "工具", input)}\n`);
						}
					}
				} else if (type === "result") {
					handled = true;
					finalText = str(o.result) ?? "";
					costUsd = usd(o.total_cost_usd) ?? costUsd;
					const subtype = str(o.subtype);
					failure =
						o.is_error === true || subtype?.startsWith("error")
							? finalText.trim() || subtype || "unknown error"
							: null;
					const snapshot = claudeUsage(o.usage);
					if (snapshot.tokens !== undefined) totals = snapshot;
				}
				break;
			}
			case "codex": {
				if (type === "thread.started") handled = true;
				if (type === "turn.started") begin("turn.completed");
				if (type === "item.started" || type === "item.completed") {
					handled = true;
					const item = asObject(o.item);
					if (item === null) return;
					const it = str(item.type) ?? "";
					if (it === "agent_message" && type === "item.completed") {
						const text = str(item.text) ?? "";
						finalText = text;
						emit(streamed === "" ? "" : "\n\n", "");
						emitAnswer(text);
					} else if (it === "command_execution") {
						signal?.(type === "item.started" ? "shell" : "result");
						discardAnswer();
						if (type === "item.started") emit(`\n\n$ ${brief(str(item.command) ?? "", 200)}\n`);
						else {
							const out = str(item.aggregated_output) ?? "";
							if (out.trim() !== "") emit(`${out.trimEnd()}\n`);
						}
					} else if (["file_change", "web_search", "mcp_tool_call", "collab_tool_call"].includes(it)) {
						signal?.(type === "item.started" ? toolActivity(it) : "result");
						discardAnswer();
					} else if (it === "reasoning" && type === "item.completed") {
						signal?.("think");
						const text = str(item.text);
						if (text !== undefined && text !== "") emit(`\n💭 ${text}\n`, text);
					} else if (it === "error") {
						failure = str(item.message) ?? brief(item);
					}
				} else if (type === "turn.completed") {
					handled = true;
					codexRetry = null;
					const usage = asObject(o.usage);
					if (usage !== null) {
						// Codex input_tokens already includes cached_input_tokens.
						const input = count(usage.input_tokens);
						const cached = count(usage.cached_input_tokens);
						const read = cached !== undefined && input !== undefined ? Math.min(cached, input) : cached;
						charge(o.turn_id ?? o.turnId ?? o.id, usageOf(usage.total_tokens, read, input, usage.output_tokens));
					}
				} else if (type === "turn.failed") {
					handled = true;
					failure = str(o.message) || str(asObject(o.error)?.message) || brief(o.error ?? o);
				}
				break;
			}
			case "dsh": {
				if (type === "session") begin("final");
				if (type === "status") handled = true;
				if (type === "status" && o.phase === "step_end") {
					const usage = asObject(o.usage);
					if (usage) charge(o.stepId ?? o.step_id ?? o.step ?? o.id, messageUsage(usage));
				} else if (type === "thinking") {
					signal?.("think");
					handled = true;
					const text = str(o.text) ?? "";
					if (text !== "") emit(`\n💭 ${text}\n`, text);
				} else if (type === "tool_call") {
					signal?.(toolActivity(str(o.tool) ?? ""));
					handled = true;
					discardAnswer();
					emit(`\n🔧 ${toolLabel(str(o.tool) ?? "工具", o.input)}\n`);
				} else if (type === "tool_result") {
					signal?.("result");
					handled = true;
					discardAnswer();
					const result = typeof o.result === "string" ? o.result : JSON.stringify(o.result ?? "");
					if (result.trim() !== "") emit(`${result.trimEnd()}\n`);
				} else if (type === "text") {
					handled = true;
					emitAnswer(str(o.text) ?? "");
				} else if (type === "final") {
					handled = true;
					finalText = str(o.text) ?? "";
					const reason = asObject(o.reason);
					const kind = str(reason?.kind);
					failure = kind !== undefined && kind !== "completed" ? (str(reason?.message) ?? `ended: ${kind}`) : null;
				}
				break;
			}
			case "mcode": {
				if (type === "thread.started") handled = true;
				if (type === "exec.started") begin("exec.completed");
				if (type === "turn.started") begin(waitingFor ?? "turn.completed");
				if (type === "item.started" || type === "item.updated" || type === "item.completed") {
					handled = true;
					const item = asObject(o.item);
					if (item === null) return;
					const it = str(item.type) ?? "";
					const id = `${it}:${str(item.id) ?? ""}`;
					if (it === "reasoning") {
						signal?.("think");
						const delta = str(item.contentDelta);
						if (type !== "item.completed" && delta !== undefined) {
							if (!messageIds.has(id)) {
								messageIds.add(id);
								emit("\n💭 ", "");
							}
							emit(delta);
						}
					} else if (it === "agent_message") {
						const delta = str(item.contentDelta);
						const content = str(item.content);
						if (type === "item.completed") {
							finalText = content ?? "";
							if (!messageIds.has(id) && content !== undefined) emitAnswer(content);
						} else if (delta !== undefined) {
							messageIds.add(id);
							emitAnswer(delta);
						}
					} else if (it === "tool_call") {
						discardAnswer();
						const tc = asObject(item.toolCall);
						const name = str(tc?.name) ?? "工具";
						if (type === "item.started") signal?.(toolActivity(name));
						else if (type === "item.completed") signal?.("result");
						if (type === "item.started") {
							emit(`\n\n🔧 ${toolLabel(name, tc?.input)}\n`);
						} else if (type === "item.completed") {
							const out = asObject(tc?.output);
							const content = out !== null && Array.isArray(out.content) ? out.content : [];
							const text = content
								.map((c) => str(asObject(c)?.text) ?? "")
								.join("")
								.trim();
							if (text !== "") emit(`${brief(text, 300)}\n`);
						}
					}
				} else if (type === "exec.completed") {
					handled = true;
					const result = asObject(o.result);
					// exec.completed normally repeats turn.completed; failed runs may have only this summary.
					const usage = asObject(result?.usage);
					if (usage) {
						const summary = messageUsage(usage, result?.usageTotalIncludesCacheRead !== false);
						if (summary.tokens !== undefined) execSummary = summary;
					}
					waitingFor = undefined;
					if (result?.usageIncomplete === true) totals.estimated = true;
					// A usage-only summary may omit output; an explicit empty output supersedes any item.
					finalText =
						result && !("output" in result) && failure === null ? (finalText ?? "") : (str(result?.output) ?? "");
					const status = str(result?.status);
					if (status === "succeeded") failure = null;
					else if (status !== undefined) failure = str(result?.error) ?? status;
				} else if (type === "turn.failed" || type === "exec.failed") {
					handled = true;
					failure = str(o.message) || str(asObject(o.error)?.message) || brief(o.error ?? o);
				} else if (type === "turn.completed") {
					handled = true;
					const usage = asObject(o.usage);
					if (usage)
						charge(o.turnId ?? o.turn_id ?? o.id, messageUsage(usage, o.usageTotalIncludesCacheRead !== false));
					if (o.usageIncomplete === true) totals.estimated = true;
				}
				break;
			}
			case "opencode": {
				if (type === "step_start") begin("step_finish");
				if (type === "text") {
					handled = true;
					emitAnswer(str(asObject(o.part)?.text) ?? "");
				} else if (type === "tool_use") {
					handled = true;
					discardAnswer();
					const part = asObject(o.part);
					const state = asObject(part?.state);
					signal?.(toolActivity(str(part?.tool) ?? ""));
					emit(`\n\n🔧 ${toolLabel(str(part?.tool) ?? "工具", state?.input)}\n`);
					const out = str(state?.output);
					if (out !== undefined && out.trim() !== "") emit(`${brief(out, 300)}\n`);
				} else if (type === "step_finish") {
					handled = true;
					const part = asObject(o.part);
					const reason = str(part?.reason);
					if (reason === "stop" && streamed.trim()) failure = null;
					else if (reason && ["length", "tool-calls", "content-filter", "error", "aborted"].includes(reason)) {
						discardAnswer();
						failure = `opencode ended: ${reason}`;
					}
					const usage = asObject(part?.tokens);
					const cache = asObject(usage?.cache);
					charge(
						part?.id ?? o.id,
						usageOf(
							usage?.total,
							cache?.read,
							usage?.input,
							usage?.output,
							usage?.reasoning,
							cache?.read,
							cache?.write,
						),
						part?.cost,
					);
				} else if (type === "error") {
					handled = true;
					failure = str(o.error) ?? brief(o.error ?? o);
				}
				break;
			}
			case "pi": {
				if (type === "message_update") {
					handled = true;
					// Deltas are previews, never a fallback for a missing or empty final message.
					finalText = "";
					const ev = asObject(o.assistantMessageEvent);
					if (ev === null) return;
					if (ev.type === "text_delta" || ev.type === "thinking_delta") {
						signal?.(ev.type === "text_delta" ? "compose" : "think");
						emit(str(ev.delta) ?? "");
					} else if (ev.type === "toolcall_end") {
						const tc = asObject(ev.toolCall);
						signal?.(toolActivity(str(tc?.name) ?? ""));
						emit(`\n\n🔧 ${toolLabel(str(tc?.name) ?? "工具", tc?.arguments)}\n`);
					} else if (ev.type === "error") {
						failure =
							str(asObject(ev.error)?.errorMessage) || str(ev.error) || `pi: ${str(ev.reason) ?? "error"}`;
					}
				} else if (type === "tool_execution_end") {
					signal?.("result");
					handled = true;
					finalText = "";
					const result = asObject(o.result);
					const content = result !== null && Array.isArray(result.content) ? result.content : [];
					const text = content
						.map((c) => str(asObject(c)?.text) ?? "")
						.join("")
						.trim();
					if (text !== "") emit(`${brief(text, 300)}\n`);
				} else if (type === "message_end") {
					handled = true;
					const message = asObject(o.message);
					if (message?.role === "assistant") piAssistant(message);
					else if (message?.role === "toolResult" || message?.role === "user") finalText = "";
				} else if (type === "agent_end") {
					handled = true;
					// Some versions expose only the summary; normally it repeats message_end.
					if (Array.isArray(o.messages)) {
						const messages = o.messages.map(asObject);
						const last = messages.at(-1);
						const assistants = messages.filter((message) => message?.role === "assistant");
						if (!piMessagesSeen) {
							for (const message of assistants) if (message) piAssistant(message);
						} else if (assistants.length > piMessagesSeen && last?.role === "assistant") {
							// A missed message_end, not a repeat of the interrupted reply.
							piAnswer(last);
							piMessagesSeen = assistants.length;
						}
						if (last?.role === "toolResult" || last?.role === "user") finalText = "";
					}
				} else if (type === "error" || (type === "startup" && o.error)) {
					handled = true;
					finalText = "";
					failure = str(o.message) || str(o.error) || brief(o.error ?? o);
				} else if (
					[
						"session",
						"startup",
						"agent_start",
						"turn_start",
						"message_start",
						"tool_execution_start",
						"tool_execution_update",
					].includes(type)
				) {
					handled = true;
					finalText = "";
				} else if (type === "turn_end") {
					handled = true;
				}
				break;
			}
		}
	}

	return {
		get handled() {
			return handled;
		},
		feed(chunk: string): void {
			// Scan only the new chunk, even if an unterminated line spans hundreds of writes.
			let from = 0;
			for (;;) {
				const at = chunk.indexOf("\n", from);
				if (at === -1) {
					pending = appendOutput(pending, chunk.slice(from));
					return;
				}
				const complete = appendOutput(pending, chunk.slice(from, at));
				pending = "";
				line(complete);
				from = at + 1;
			}
		},
		finalize(exitCode: number | null, stderr: string, lastMessage?: string | null): Parsed | null {
			if (pending !== "") {
				line(pending);
				pending = "";
			}
			if (!handled) return null;
			const text = waitingFor ? "" : (finalText ?? streamed).trim();
			// Codex may have written the answer to -o but streamed only usage or progress.
			const error = failure ?? codexRetry;
			const answer = harness === "codex" && !error ? lastMessage?.trim() || text : text;
			const parsed = answerOutcome(answer, stderr, exitCode, error);
			if (costUsd !== undefined) parsed.costUsd = costUsd;
			// The exec summary is a fallback, not an additional turn, even if replayed out of order.
			if (totals.tokens === undefined || totals.tokens === execSummary.tokens) Object.assign(parsed, execSummary);
			return { ...parsed, ...totals };
		},
	};
}

/** The first executable file named `name` on `path`, else under `~/.local/bin`; null when there is none. */
export function resolveBinary(name: string, path: string, home: string): string | null {
	const dirs = [...path.split(delimiter).filter((d) => d !== ""), join(home, ".local", "bin")];
	for (const dir of dirs) {
		// Resolve before spawn changes cwd: never re-interpret a checked relative PATH entry in the project.
		const candidate = resolvePath(dir, name);
		try {
			const stat = statSync(candidate);
			if (stat.isFile() && (stat.mode & 0o111) !== 0) return candidate;
		} catch {
			// Not there.
		}
	}
	return null;
}

function validateRequest(req: RunRequest): string | null {
	if (!(HARNESSES as readonly string[]).includes(req.harness)) return `unknown harness: ${req.harness}`;
	if (typeof req.prompt !== "string" || req.prompt.trim() === "") return "no prompt";
	// Only opencode places the prompt on argv; Node's NUL diagnostic would echo it back.
	if (req.harness === "opencode" && req.prompt.includes("\0")) return "invalid prompt: NUL in argument";
	if (typeof req.cwd !== "string" || !isAbsolute(req.cwd)) return "cwd must be an absolute path";
	for (const field of ["model", "effort"] as const) {
		const value = req[field];
		if (value === undefined || (typeof value === "string" && blank(value))) continue;
		if (typeof value !== "string" || value.trimStart().startsWith("-") || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) {
			return `invalid ${field}`;
		}
	}
	// Node clamps non-finite, negative and overflowing delays to a 1 ms timer.
	const timeout = req.timeoutSec;
	if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0 && timeout * 1000 <= 2 ** 31 - 1)) {
		return "invalid timeoutSec";
	}
	const stat = (() => {
		try {
			return statSync(req.cwd);
		} catch {
			return null;
		}
	})();
	if (stat === null) return "cwd does not exist";
	if (!stat.isDirectory()) return "cwd is not a folder";
	return null;
}

function codexLastMessage(runDir: string): string | null {
	let fd: number;
	try {
		// The child controls this path. Never follow a link or block the server opening a pipe.
		fd = openSync(join(runDir, "last-message.txt"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	} catch {
		return null;
	}
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile()) return null;
		if (stat.size > MAX_CAPTURE) throw new Error("Codex answer exceeds output limit");
		const bytes = Buffer.alloc(stat.size);
		if (readSync(fd, bytes) !== bytes.length) throw new Error("incomplete Codex answer file");
		return bytes.toString("utf8");
	} finally {
		closeSync(fd);
	}
}

function parseResult(
	req: RunRequest,
	stdout: string,
	stderr: string,
	exitCode: number | null,
	lastMessage: string | null,
): Parsed {
	if (!stdout.trim() && req.harness !== "codex") return plainOutcome(stdout, stderr, exitCode);
	switch (req.harness) {
		case "claude":
			return parseClaude(stdout, stderr, exitCode);
		case "codex":
			return parseCodex(stdout, stderr, exitCode, lastMessage);
		case "opencode":
			return parseOpencode(stdout, stderr, exitCode);
		case "dsh":
		case "mcode":
		case "pi":
			return parsePlain(stdout, stderr, exitCode);
	}
}

function killGroup(child: ChildProcess): void {
	try {
		if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
	} catch {
		try {
			child.kill("SIGKILL");
		} catch {
			// Already gone.
		}
	}
}

/**
 * Starts one harness headless; `onOutput` gets raw stdout/stderr chunks as they arrive (for a live preview). `done`
 * never rejects: a failure is a `RunResult` with `ok: false`. `stop()` kills the process group; `done` then resolves
 * with `error: "stopped"`.
 */
export function startRun(
	request: RunRequest,
	onOutput?: (chunk: string) => void,
	onActivity?: (kind: Activity) => void,
): RunHandle {
	const began = Date.now();
	const req = { ...request };
	const model = typeof req.model === "string" && req.model.trim() !== "" ? req.model : null;
	let runDir: string;
	let settled = false;
	let resolve!: (result: RunResult) => void;
	const done = new Promise<RunResult>((res) => {
		resolve = res;
	});
	let stdout = "";
	let stderr = "";
	const settle = (partial: Parsed & { exitCode: number | null }) => {
		if (settled) return;
		settled = true;
		if (runDir) {
			try {
				rmSync(runDir, { recursive: true, force: true });
			} catch {
				// Best effort, including synchronous errors before spawn returned.
			}
		}
		resolve({
			...partial,
			error: partial.error?.slice(-MAX_DIAGNOSTIC) ?? null,
			harness: req.harness,
			model,
			durationMs: Date.now() - began,
		});
	};

	const problem = validateRequest(req);
	if (problem !== null) {
		settle({ ok: false, text: null, error: problem, exitCode: null });
		return { done, stop() {} };
	}

	const binary = resolveBinary(req.harness, process.env.PATH ?? "", homedir());
	if (binary === null) {
		settle({ ok: false, text: null, error: `cannot find ${req.harness} on PATH`, exitCode: null });
		return { done, stop() {} };
	}

	const timeoutSec = req.timeoutSec ?? 600;
	let child: ChildProcess;
	let invocation: Invocation;
	try {
		runDir = mkdtempSync(resolvePath(tmpdir(), "agent-room-run-"));
		invocation = buildInvocation(req, runDir, timeoutSec);
		for (const file of invocation.files ?? []) {
			mkdirSync(dirname(file.path), { recursive: true });
			writeFileSync(file.path, file.content);
		}
		child = spawn(binary, invocation.args, {
			cwd: req.cwd,
			env: process.env,
			stdio: ["pipe", "pipe", "pipe"],
			detached: true,
		});
	} catch (error) {
		settle({ ok: false, text: null, error: errorText(error), exitCode: null });
		return { done, stop() {} };
	}

	let ended = false;
	const outDecoder = new StringDecoder("utf8");
	const errDecoder = new StringDecoder("utf8");
	let aborted: string | null = null;
	const abort = (reason: string) => {
		if (ended || aborted !== null) return;
		aborted = reason;
		killGroup(child);
		// A descendant may have established a separate process group but kept these pipes.
		// Wait for the child, not that unrelated process, before resolving `done`.
		child.stdin?.destroy();
		child.stdout?.destroy();
		child.stderr?.destroy();
	};
	const timer = setTimeout(() => abort(`timed out after ${timeoutSec}s`), timeoutSec * 1000);

	const preview = (chunk: string) => {
		if (aborted !== null) return;
		try {
			onOutput?.(chunk);
		} catch {
			// A preview that throws never breaks the run.
		}
	};

	let conversationChars = 0;
	let hasConversation = false;
	const translator = createTranslator(
		req.harness,
		(text, source = text) => {
			// Empty deltas and presentation-only markers aren't evidence that a prompt was processed.
			conversationChars += source.length;
			if (source.trim()) hasConversation = true;
			preview(text);
		},
		(kind) => {
			if (aborted === null) {
				try {
					onActivity?.(kind);
				} catch {
					/* Observers cannot interrupt a run. */
				}
			}
		},
	);
	const feed = (text: string) => {
		translator.feed(text);
		// Raw output is needed only for the non-streaming parser fallback.
		stdout = translator.handled ? "" : appendOutput(stdout, text);
	};
	child.stdout?.on("data", (chunk: Buffer) => {
		if (aborted !== null) return;
		try {
			feed(outDecoder.write(chunk));
		} catch (error) {
			abort(errorText(error));
		}
	});
	child.stderr?.on("data", (chunk: Buffer) => {
		stderr = (stderr + errDecoder.write(chunk)).slice(-MAX_DIAGNOSTIC);
	});
	child.stdout?.on("error", (error) => abort(errorText(error)));
	child.stderr?.on("error", (error) => abort(errorText(error)));

	child.on("error", (error) => {
		if (ended) return;
		ended = true;
		clearTimeout(timer);
		settle({ ok: false, text: null, error: aborted ?? errorText(error), exitCode: null });
	});

	const finish = (code: number | null) => {
		if (aborted === null) feed(outDecoder.end());
		stderr = (stderr + errDecoder.end()).slice(-MAX_DIAGNOSTIC);
		const lastMessage = aborted === null && req.harness === "codex" ? codexLastMessage(runDir) : null;
		const parsed =
			translator.finalize(code, stderr, lastMessage) ?? parseResult(req, stdout, stderr, code, lastMessage);
		// A final answer often repeats streamed deltas. Count it once, never JSONL envelopes or startup errors.
		if (parsed.tokens === undefined) {
			const rawEvents =
				!translator.handled && parsed.text === stdout.trim() && /^[ \t]*\{[^\n]*"type"[ \t]*:/m.test(stdout);
			const answerChars = parsed.ok && !rawEvents ? (parsed.text?.length ?? 0) : 0;
			const chars = Math.max(hasConversation ? conversationChars : 0, answerChars);
			if (chars > 0) {
				parsed.tokens = Math.ceil((req.prompt.length + chars) / 4);
				parsed.estimated = true;
			}
		}
		if (aborted !== null) {
			settle({ ...parsed, ok: false, text: null, error: aborted, exitCode: null });
		} else {
			if (!translator.handled && (stdout !== "" || stderr !== "")) preview(stdout + stderr);
			settle({ ...parsed, exitCode: code });
		}
	};
	child.on("close", (code) => {
		if (ended) return;
		ended = true;
		clearTimeout(timer);
		try {
			finish(code);
		} catch (error) {
			settle({ ok: false, text: null, error: aborted ?? errorText(error), exitCode: null });
		}
	});

	// A CLI may finish without reading all of stdin (EPIPE).
	child.stdin?.on("error", () => {});
	try {
		child.stdin?.end(invocation.stdin);
	} catch (error) {
		abort(errorText(error));
	}
	return { done, stop: () => abort("stopped") };
}
