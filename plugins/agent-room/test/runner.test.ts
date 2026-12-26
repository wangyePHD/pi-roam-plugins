// The external harness layer: what each of the six CLIs is started with, how its output is read, and how a run ends
// (done, stopped, timed out). No case reaches the network: the runs use stand-in binaries on a PATH of their own.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HARNESS_INFO } from "../models.ts";
import {
	buildInvocation,
	createTranslator,
	dshPatch,
	HARNESSES,
	type HarnessId,
	parseClaude,
	parseCodex,
	parseOpencode,
	parsePlain,
	resolveBinary,
	short,
	startRun,
} from "../runner.ts";

const REQUEST = { prompt: "P", cwd: "/work" };

let root: string;
let bin: string;
let work: string;
let path: string | undefined;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "agent-room-runner-"));
	bin = join(root, "bin");
	work = join(root, "work");
	mkdirSync(bin);
	mkdirSync(work);
	path = process.env.PATH;
	process.env.PATH = `${bin}${delimiter}${path ?? ""}`;
});
afterEach(() => {
	if (path === undefined) delete process.env.PATH;
	else process.env.PATH = path;
	rmSync(root, { recursive: true, force: true });
});

/** A stand-in for a harness CLI: an executable shell script of that name on the test's PATH. */
function standIn(name: string, script: string) {
	writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
	chmodSync(join(bin, name), 0o755);
}

async function eventually(check: () => boolean, what: string) {
	for (let i = 0; i < 500; i++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail(`gave up waiting for ${what}`);
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

describe("the command line of a run", () => {
	it("claude streams JSON events, read-only by default", () => {
		const run = buildInvocation({ ...REQUEST, harness: "claude" }, "/run");
		assert.deepEqual(run.args, ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
		assert.equal(run.stdin, "P");
		assert.equal(run.files, undefined);
	});

	it("claude takes a model, an effort and, when it may write, skips permissions", () => {
		const run = buildInvocation({ ...REQUEST, harness: "claude", model: "m", effort: "high", write: true }, "/run");
		assert.deepEqual(run.args, [
			"-p",
			"--output-format",
			"stream-json",
			"--verbose",
			"--include-partial-messages",
			"--model",
			"m",
			"--effort",
			"high",
			"--dangerously-skip-permissions",
		]);
	});

	it("codex writes its last message into the run's own folder", () => {
		const run = buildInvocation({ ...REQUEST, harness: "codex" }, "/run");
		assert.deepEqual(run.args, ["exec", "--skip-git-repo-check", "--json", "-o", join("/run", "last-message.txt")]);
		assert.equal(run.stdin, "P");
	});

	it("codex takes a model, a reasoning effort and a workspace-write sandbox", () => {
		const run = buildInvocation({ ...REQUEST, harness: "codex", model: "m", effort: "high", write: true }, "/run");
		assert.deepEqual(run.args, [
			"exec",
			"--skip-git-repo-check",
			"--json",
			"-o",
			join("/run", "last-message.txt"),
			"-m",
			"m",
			"-c",
			'model_reasoning_effort="high"',
			"-s",
			"workspace-write",
			"-c",
			'approval_policy="never"',
		]);
	});

	it("dsh reads the task from stdin behind its patch file", () => {
		const run = buildInvocation({ ...REQUEST, harness: "dsh" }, "/run");
		assert.deepEqual(run.args, ["--profile", "headless", "--patch", join("/run", "dsh-patch.yml"), "--json", "-"]);
		assert.equal(run.stdin, "P");
		assert.deepEqual(run.files, [{ path: join("/run", "dsh-patch.yml"), content: dshPatch(null) }]);
	});

	it("dsh's patch names the DeepSeek provider and the model", () => {
		assert.equal(
			dshPatch("deepseek-v4-pro"),
			"- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-v4-pro\n",
		);
		assert.match(dshPatch(null), /model: deepseek-flash\n$/);
		const run = buildInvocation({ ...REQUEST, harness: "dsh", model: "deepseek-v4-pro", write: true }, "/run");
		assert.deepEqual(run.args, [
			"--profile",
			"headless",
			"--patch",
			join("/run", "dsh-patch.yml"),
			"--json",
			"--approval-policy",
			"never",
			"--permission-mode",
			"workspace-write",
			"-",
		]);
		assert.match(run.files?.[0].content ?? "", /model: deepseek-v4-pro\n$/);
	});

	it("mcode gets its folder, a timeout five seconds under the run's, and a permission policy", () => {
		const read = buildInvocation({ ...REQUEST, harness: "mcode" }, "/run", 600);
		assert.deepEqual(read.args, [
			"exec",
			"--output-format",
			"stream-json",
			"--cwd",
			"/work",
			"--timeout",
			"595s",
			"--permission",
			"smart",
			"--input",
			"-",
		]);
		const write = buildInvocation(
			{ ...REQUEST, harness: "mcode", model: "MiniMax-M3", effort: "low", write: true },
			"/run",
			60,
		);
		assert.deepEqual(write.args.slice(7), [
			"--permission",
			"full",
			"--model",
			"minimax/MiniMax-M3",
			"--effort",
			"low",
			"--input",
			"-",
		]);
		assert.equal(write.args[6], "55s");
	});

	it("mcode's timeout never drops under ten seconds, and a model with a provider is left alone", () => {
		const run = buildInvocation({ ...REQUEST, harness: "mcode", model: "deepseek/deepseek-flash" }, "/run", 3);
		assert.equal(run.args[6], "10s");
		assert.equal(run.args[run.args.indexOf("--model") + 1], "deepseek/deepseek-flash");
	});

	it("opencode takes the prompt as an argument, not on stdin", () => {
		const run = buildInvocation({ ...REQUEST, harness: "opencode" }, "/run");
		assert.deepEqual(run.args, ["run", "--format", "json", "--", "P"]);
		assert.equal(run.stdin, "");
		const withModel = buildInvocation({ ...REQUEST, harness: "opencode", model: "deepseek/deepseek-flash" }, "/run");
		assert.deepEqual(withModel.args, ["run", "--format", "json", "-m", "deepseek/deepseek-flash", "--", "P"]);
	});

	it("pi prints without a session and trusts the folder when it may write", () => {
		const run = buildInvocation({ ...REQUEST, harness: "pi" }, "/run");
		assert.deepEqual(run.args, ["-p", "--mode", "json", "--no-session"]);
		assert.equal(run.stdin, "P");
		const write = buildInvocation({ ...REQUEST, harness: "pi", model: "m", effort: "low", write: true }, "/run");
		assert.deepEqual(write.args, [
			"-p",
			"--mode",
			"json",
			"--no-session",
			"--model",
			"m",
			"--thinking",
			"low",
			"--approve",
		]);
	});

	it("only pure plans drop Pi and Claude tools and MCP, without changing models or project context", () => {
		for (const harness of HARNESSES) {
			const req = { ...REQUEST, harness, model: "chosen", effort: "high" };
			const normal = buildInvocation(req, "/run");
			const plan = buildInvocation({ ...req, phase: "plan", write: true }, "/run");
			const flags =
				harness === "pi"
					? ["--no-tools", "--no-mcp"]
					: harness === "claude"
						? ["--tools", "", "--strict-mcp-config"]
						: [];
			assert.deepEqual(plan, { ...normal, args: [...normal.args, ...flags] }, harness);
			assert.deepEqual(buildInvocation({ ...req, phase: "plan" }, "/run"), plan, harness);
			for (const phase of ["review", "final"] as const) {
				for (const write of [true, false]) {
					assert.deepEqual(
						buildInvocation({ ...req, phase, write }, "/run"),
						buildInvocation({ ...req, write }, "/run"),
						harness,
					);
				}
			}
		}
	});

	it("an empty or blank model and effort are the harness's defaults", () => {
		for (const harness of HARNESSES) {
			const blank = buildInvocation({ ...REQUEST, harness, model: "", effort: "" }, "/run");
			const spaced = buildInvocation({ ...REQUEST, harness, model: "  ", effort: " " }, "/run");
			assert.deepEqual(spaced.args, blank.args, harness);
			assert.equal(blank.args.includes("--model"), false, harness);
			assert.equal(blank.args.includes("-m"), false, harness);
		}
	});
});

describe("reading what a harness printed", () => {
	it("claude: the result, its cost, and no error", () => {
		const parsed = parseClaude('{"result":"pong","is_error":false,"total_cost_usd":0.0123}', "", 0);
		assert.deepEqual(parsed, { ok: true, text: "pong", error: null, costUsd: 0.0123 });
	});

	it("claude: an error the JSON reports fails the run and says why", () => {
		const parsed = parseClaude('{"result":"quota exceeded","is_error":true,"total_cost_usd":0.01}', "", 0);
		assert.equal(parsed.ok, false);
		assert.equal(parsed.error, "quota exceeded");
		assert.equal(parsed.text, "quota exceeded");
		assert.equal(parseClaude('{"is_error":true,"subtype":"overloaded"}', "", 0).error, "overloaded");
	});

	it("claude: output that is no JSON is the text, and a failure falls back to stderr", () => {
		assert.deepEqual(parseClaude("  plain words \n", "", 0), { ok: true, text: "plain words", error: null });
		const failed = parseClaude("", "boom\n", 2);
		assert.equal(failed.ok, false);
		assert.equal(failed.text, null);
		assert.equal(failed.error, "boom");
		assert.equal(parseClaude("", "", 3).error, "exit code 3");
		assert.equal(parseClaude("", "", null).error, "the process was killed");
	});

	it("claude: a warning before the JSON does not hide it", () => {
		const parsed = parseClaude('warning: update available\n{"result":"pong","total_cost_usd":0.5}', "", 0);
		assert.equal(parsed.text, "pong");
		assert.equal(parsed.costUsd, 0.5);
	});

	it("codex: the last-message file is the answer, stdout the fallback", () => {
		assert.deepEqual(parseCodex("log\n", "", 0, " the last message \n"), {
			ok: true,
			text: "the last message",
			error: null,
		});
		assert.deepEqual(parseCodex(" log only \n", "", 0, ""), { ok: true, text: "log only", error: null });
		assert.deepEqual(parseCodex("log\n", "", 0, null), { ok: true, text: "log", error: null });
	});

	it("codex: no answer is a failure, and the tail of stdout says why", () => {
		const failed = parseCodex("x".repeat(1000), "", 1, null);
		assert.equal(failed.ok, false);
		assert.equal(failed.text?.length, 1000);
		const error = failed.error ?? "";
		assert.equal(error.length, 601);
		assert.equal(error.endsWith("…"), true);
		assert.equal(parseCodex("", "", 1, null).text, null);
		assert.equal(parseCodex("", "codex said no", 1, null).error, "codex said no");
	});

	it("opencode: the text parts in order make the answer", () => {
		const stdout = [
			'{"type":"step-start","part":{"type":"step-start"}}',
			"not json",
			'{"type":"text","part":{"type":"text","text":"po"}}',
			'{"type":"tool","part":{"type":"tool","text":"ignored"}}',
			'{"type":"text","part":{"type":"text","text":"ng"}}',
		].join("\n");
		assert.deepEqual(parseOpencode(stdout, "", 0), { ok: true, text: "pong", error: null });
	});

	it("opencode: an error event fails the run, and silence does too", () => {
		const withError = parseOpencode('{"type":"error","error":"model not found"}\n', "", 0);
		assert.equal(withError.ok, false);
		assert.equal(withError.error, "model not found");
		assert.deepEqual(parseOpencode("", "", 0), { ok: false, text: null, error: "exit code 0" });
		assert.equal(parseOpencode("", "stderr words", 1).error, "stderr words");
	});

	it("a plain harness: stdout is the answer", () => {
		assert.deepEqual(parsePlain(" pong \n", "noise", 0), { ok: true, text: "pong", error: null });
		assert.deepEqual(parsePlain("", "it broke", 1), { ok: false, text: null, error: "it broke" });
		assert.deepEqual(parsePlain("partial", "", 1), { ok: false, text: "partial", error: "partial" });
	});

	it("a long error is cut", () => {
		assert.equal(short("abc"), "abc");
		assert.equal(short("x".repeat(601)).length, 601);
		assert.equal(short("x".repeat(601)).endsWith("…"), true);
	});
});

describe("token usage", () => {
	it("claude: counts input, output, cache reads and cache writes from the result event", () => {
		const translator = createTranslator("claude", () => {});
		translator.feed(
			'{"type":"result","result":"pong","usage":{"input_tokens":100,"output_tokens":50,"cache_read_input_tokens":900,"cache_creation_input_tokens":40}}\n',
		);
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 1090);
		assert.equal(parsed?.cacheReadTokens, 900);
		assert.equal(parsed?.text, "pong");
	});

	it("codex: sums turns without adding cached input or reasoning twice", () => {
		const translator = createTranslator("codex", () => {});
		translator.feed(
			'{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5,"cached_input_tokens":7,"reasoning_output_tokens":2}}\n',
		);
		translator.feed(
			'{"type":"turn.completed","usage":{"input_tokens":20,"output_tokens":3,"cached_input_tokens":10}}',
		);
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 38);
		assert.equal(parsed?.cacheReadTokens, 17);
	});

	it("dsh: counts only step_end usage; reasoning is included in output and caches are disjoint", () => {
		const translator = createTranslator("dsh", () => {});
		translator.feed(
			'{"type":"status","phase":"step_end","usage":{"inputTokens":5,"outputTokens":7,"reasoningTokens":3,"cacheReadTokens":20,"cacheWriteTokens":2}}\n',
		);
		translator.feed('{"type":"status","phase":"step_end","usage":{"totalTokens":101,"cacheReadTokens":70}}\n');
		translator.feed('{"type":"final","text":"done","usage":{"totalTokens":135}}\n');
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 135);
		assert.equal(parsed?.cacheReadTokens, 90);
	});

	it("mcode: counts inputTokens, outputTokens and cache reads from turn.completed", () => {
		const translator = createTranslator("mcode", () => {});
		translator.feed('{"type":"turn.completed","usage":{"inputTokens":10,"outputTokens":5,"cacheReadTokens":80}}\n');
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 95);
		assert.equal(parsed?.cacheReadTokens, 80);
	});

	it("mcode: handles cache-inclusive totals, older totals and duplicate exec summaries", () => {
		const translator = createTranslator("mcode", () => {});
		translator.feed(
			'{"type":"turn.completed","usageTotalIncludesCacheRead":false,"usage":{"totalTokens":10,"cacheReadTokens":30}}\n',
		);
		translator.feed(
			'{"type":"turn.completed","usageTotalIncludesCacheRead":true,"usage":{"totalTokens":40,"cacheReadTokens":20}}\n',
		);
		translator.feed('{"type":"exec.completed","result":{"usage":{"totalTokens":80,"cacheReadTokens":50}}}\n');
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 80);
		assert.equal(parsed?.cacheReadTokens, 50);
	});

	it("mcode: keeps billed usage even when only a failed exec summary is available", () => {
		const translator = createTranslator("mcode", () => {});
		translator.feed(
			'{"type":"exec.completed","result":{"status":"failed","usage":{"inputTokens":10,"outputTokens":5,"cacheReadTokens":8,"cacheWriteTokens":2}}}\n',
		);
		const parsed = translator.finalize(1, "");
		assert.equal(parsed?.ok, false);
		assert.equal(parsed?.tokens, 25);
		assert.equal(parsed?.cacheReadTokens, 8);
	});

	it("pi: counts input, output and cache from message_end.message.usage, and its cost", () => {
		const translator = createTranslator("pi", () => {});
		translator.feed(
			'{"type":"message_end","message":{"role":"assistant","usage":{"input":7,"output":3,"cacheRead":60,"cacheWrite":5,"cost":{"total":0.12}}}}\n',
		);
		translator.feed(
			'{"type":"message_end","message":{"role":"assistant","usage":{"totalTokens":30,"cacheRead":10}}}\n',
		);
		translator.feed('{"type":"message_end","message":{"role":"toolResult","usage":{"input":1000}}}\n');
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 105);
		assert.equal(parsed?.cacheReadTokens, 70);
		assert.equal(parsed?.costUsd, 0.12);
	});

	it("opencode: sums input/output/reasoning across step_finish events", () => {
		const translator = createTranslator("opencode", () => {});
		translator.feed(
			'{"type":"step_finish","part":{"type":"step_finish","tokens":{"input":4,"output":5,"reasoning":1}}}\n',
		);
		translator.feed(
			'{"type":"step_finish","part":{"type":"step_finish","tokens":{"input":2,"output":3,"cache":{"read":20}}}}\n',
		);
		translator.feed(
			'{"type":"step_finish","part":{"tokens":{"total":50,"input":10,"output":15,"reasoning":5,"cache":{"read":25}}}}\n',
		);
		const parsed = translator.finalize(0, "");
		assert.equal(parsed?.tokens, 85);
		assert.equal(parsed?.cacheReadTokens, 45);
	});

	it("estimates tokens when a harness reports no usage", async () => {
		standIn("dsh", "echo pong");
		const result = await startRun({ harness: "dsh", prompt: "hello world", cwd: work }).done;
		assert.equal(result.ok, true);
		assert.equal(result.tokens, 4);
		assert.equal(result.estimated, true);
	});

	it("estimates from the dialogue, not metadata, duplicate finals or JSONL framing", async () => {
		standIn(
			"dsh",
			`printf '%s\\n' '{"type":"session","id":"${"s".repeat(2000)}"}' '{"type":"text","text":"pong"}' '{"type":"final","text":"pong"}'`,
		);
		const result = await startRun({ harness: "dsh", prompt: "ping", cwd: work }).done;
		assert.equal(result.tokens, 2);
		assert.equal(result.estimated, true);
		assert.equal(result.cacheReadTokens, undefined);
	});

	it("reads a sole unterminated result line and estimates only when counters are absent", async () => {
		standIn(
			"claude",
			`printf '%s' '{"type":"result","result":"pong","usage":{"input_tokens":10,"cache_read_input_tokens":12,"output_tokens":2}}'`,
		);
		const measured = await startRun({ harness: "claude", prompt: "ping", cwd: work }).done;
		assert.equal(measured.tokens, 24);
		assert.equal(measured.cacheReadTokens, 12);
		assert.ok(!measured.estimated);
		standIn("claude", `printf '%s' '{"type":"result","result":"pong","usage":{}}'`);
		const estimated = await startRun({ harness: "claude", prompt: "ping", cwd: work }).done;
		assert.equal(estimated.tokens, 2);
		assert.equal(estimated.estimated, true);
	});

	it("does not charge prompt tokens for validation, spawn or CLI startup failures", async () => {
		const req = { harness: "pi" as const, prompt: "do not charge", cwd: work };
		const validation = await startRun({ ...req, cwd: "relative" }).done;
		standIn("pi", "exit 1");
		writeFileSync(join(bin, "pi"), `#!${join(root, "missing")}\n`);
		const spawn = await startRun(req).done;
		standIn("pi", `echo '{"type":"startup","error":"model missing"}'\nexit 1`);
		const startup = await startRun(req).done;
		for (const result of [validation, spawn, startup]) {
			assert.equal(result.ok, false);
			assert.equal(result.tokens, undefined);
			assert.equal(result.estimated, undefined);
		}
	});
});

describe("finding a harness's binary", () => {
	it("takes the first executable on PATH", () => {
		const first = join(root, "first");
		const second = join(root, "second");
		mkdirSync(first);
		mkdirSync(second);
		writeFileSync(join(first, "thing"), "#!/bin/sh\n");
		chmodSync(join(first, "thing"), 0o755);
		writeFileSync(join(second, "thing"), "#!/bin/sh\n");
		chmodSync(join(second, "thing"), 0o755);
		assert.equal(resolveBinary("thing", `${first}${delimiter}${second}`, root), join(first, "thing"));
		assert.equal(resolveBinary("thing", `${second}${delimiter}${first}`, root), join(second, "thing"));
	});

	it("skips what is not an executable file", () => {
		const dir = join(root, "dir");
		mkdirSync(dir);
		mkdirSync(join(dir, "folder"));
		writeFileSync(join(dir, "plain"), "text");
		writeFileSync(join(dir, "script"), "#!/bin/sh\n");
		chmodSync(join(dir, "script"), 0o755);
		assert.equal(resolveBinary("folder", dir, root), null);
		assert.equal(resolveBinary("plain", dir, root), null);
		assert.equal(resolveBinary("missing", dir, root), null);
		assert.equal(resolveBinary("script", dir, root), join(dir, "script"));
	});

	it("falls back to ~/.local/bin", () => {
		const local = join(root, "home", ".local", "bin");
		mkdirSync(local, { recursive: true });
		writeFileSync(join(local, "thing"), "#!/bin/sh\n");
		chmodSync(join(local, "thing"), 0o755);
		assert.equal(resolveBinary("thing", "", join(root, "home")), join(local, "thing"));
		assert.equal(resolveBinary("thing", "", join(root, "elsewhere")), null);
	});
});

describe("a run", () => {
	it("sends the prompt on stdin and returns what the harness printed", async () => {
		standIn("pi", "cat");
		const chunks: string[] = [];
		const handle = startRun({ harness: "pi", prompt: "hello", cwd: work }, (chunk) => chunks.push(chunk));
		const result = await handle.done;
		assert.equal(result.ok, true);
		assert.equal(result.harness, "pi");
		assert.equal(result.model, null);
		assert.equal(result.text, "hello");
		assert.equal(result.error, null);
		assert.equal(result.exitCode, 0);
		assert.equal(result.durationMs >= 0, true);
		assert.equal(chunks.join("").includes("hello"), true);
	});

	it("reports the model it was given", async () => {
		standIn("pi", "echo pong");
		const result = await startRun({ harness: "pi", prompt: "P", cwd: work, model: "m" }).done;
		assert.equal(result.model, "m");
		assert.equal(result.text, "pong");
	});

	it("reads claude's JSON and its cost", async () => {
		standIn("claude", 'cat > /dev/null\nprintf \'%s\' \'{"result":"pong","is_error":false,"total_cost_usd":0.25}\'');
		const result = await startRun({ harness: "claude", prompt: "P", cwd: work }).done;
		assert.equal(result.ok, true);
		assert.equal(result.text, "pong");
		assert.equal(result.costUsd, 0.25);
	});

	it("reads codex's last message out of the run's folder", async () => {
		standIn(
			"codex",
			'out=""\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then shift; out="$1"; fi; shift; done\ncat > /dev/null\nprintf \'the last message\' > "$out"\nprintf \'log line\\n\'',
		);
		const chunks: string[] = [];
		const result = await startRun({ harness: "codex", prompt: "P", cwd: work }, (chunk) => chunks.push(chunk)).done;
		assert.equal(result.ok, true);
		assert.equal(result.text, "the last message");
		assert.equal(chunks.join("").includes("log line"), true);
	});

	it("writes dsh's patch before starting it", async () => {
		standIn(
			"dsh",
			'while [ $# -gt 0 ]; do if [ "$1" = "--patch" ]; then shift; cat "$1"; fi; shift; done\ncat > /dev/null',
		);
		const result = await startRun({ harness: "dsh", prompt: "P", cwd: work, model: "deepseek-v4-pro" }).done;
		assert.equal(result.ok, true);
		assert.equal(result.text, dshPatch("deepseek-v4-pro").trim());
	});

	it("fails with what the harness wrote to stderr", async () => {
		standIn("mcode", "cat > /dev/null\necho 'mcode is unhappy' >&2\nexit 4");
		const result = await startRun({ harness: "mcode", prompt: "P", cwd: work }).done;
		assert.equal(result.ok, false);
		assert.equal(result.error, "mcode is unhappy");
		assert.equal(result.exitCode, 4);
	});

	it("stop() kills the whole process group and the run says it was stopped", async () => {
		const pidFile = join(root, "grandchild.pid");
		standIn("pi", `sleep 30 &\necho $! > "${pidFile}"\nwait`);
		const handle = startRun({ harness: "pi", prompt: "P", cwd: work, timeoutSec: 60 });
		await eventually(() => {
			try {
				return readFileSync(pidFile, "utf8").trim() !== "";
			} catch {
				return false;
			}
		}, "the stand-in to start its child");
		const grandchild = Number(readFileSync(pidFile, "utf8").trim());
		handle.stop();
		const result = await handle.done;
		assert.equal(result.ok, false);
		assert.equal(result.error, "stopped");
		assert.equal(result.text, null);
		assert.equal(result.exitCode, null);
		await eventually(() => !alive(grandchild), "the group to be killed");
	});

	it("a run that takes too long is timed out", async () => {
		standIn("pi", "sleep 30");
		const result = await startRun({ harness: "pi", prompt: "P", cwd: work, timeoutSec: 1 }).done;
		assert.equal(result.ok, false);
		assert.equal(result.error, "timed out after 1s");
		assert.equal(result.exitCode, null);
		assert.equal(result.durationMs >= 1000, true);
	});

	it("stop() after the run ended changes nothing", async () => {
		standIn("pi", "echo done");
		const handle = startRun({ harness: "pi", prompt: "P", cwd: work });
		const result = await handle.done;
		handle.stop();
		handle.stop();
		assert.equal(await handle.done, result);
		assert.equal(result.ok, true);
	});

	it("a preview that throws does not break the run", async () => {
		standIn("pi", "echo hi");
		const result = await startRun({ harness: "pi", prompt: "P", cwd: work }, () => {
			throw new Error("the preview broke");
		}).done;
		assert.equal(result.ok, true);
		assert.equal(result.text, "hi");
	});

	it("refuses a request it cannot start, without throwing", async () => {
		standIn("pi", "echo hi");
		const unknown = await startRun({ harness: "gemini" as unknown as HarnessId, prompt: "P", cwd: work }).done;
		assert.equal(unknown.ok, false);
		assert.match(unknown.error ?? "", /^unknown harness: gemini/);
		assert.equal(unknown.durationMs >= 0, true);

		const noPrompt = await startRun({ harness: "pi", prompt: "", cwd: work }).done;
		assert.equal(noPrompt.error, "no prompt");

		const relative = await startRun({ harness: "pi", prompt: "P", cwd: "work" }).done;
		assert.match(relative.error ?? "", /^cwd must be an absolute path/);

		const missing = await startRun({ harness: "pi", prompt: "P", cwd: join(root, "nowhere") }).done;
		assert.match(missing.error ?? "", /^cwd does not exist/);

		const file = join(root, "a-file");
		writeFileSync(file, "text");
		const notFolder = await startRun({ harness: "pi", prompt: "P", cwd: file }).done;
		assert.match(notFolder.error ?? "", /^cwd is not a folder/);
	});
});

describe("what the member cards offer", () => {
	it("lists the six harnesses in order", () => {
		assert.deepEqual(
			HARNESS_INFO.map((info) => info.id),
			[...HARNESSES],
		);
	});

	it("gives every harness a title, a default first, and no model twice", () => {
		for (const info of HARNESS_INFO) {
			assert.ok(info.title.length > 0, info.id);
			assert.equal(info.models[0]?.value, "", info.id);
			assert.ok((info.models[0]?.label ?? "").length > 0, info.id);
			const values = info.models.map((model) => model.value);
			assert.equal(new Set(values).size, values.length, info.id);
			for (const model of info.models) assert.ok(model.label.length > 0, `${info.id}: ${model.value}`);
		}
	});
});
