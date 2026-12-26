// Fake executables only. No real harness, shell, network or host PATH/home fallback.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import {
	buildInvocation,
	dshPatch,
	HARNESSES,
	type HarnessId,
	type RunHandle,
	type RunRequest,
	resolveBinary,
	startRun,
} from "../runner.ts";

const original = { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
// Reuse one executable for the suite to avoid a fresh macOS executable check for every case.
const suiteRoot = realpathSync(mkdtempSync(join(tmpdir(), "qa-process-")));
const entry = join(suiteRoot, "entry.mjs");
writeFileSync(
	entry,
	`#!${process.execPath}\nimport { pathToFileURL } from 'node:url';\nawait import(pathToFileURL(process.cwd()+'/fake.mjs'));\n`,
	{ mode: 0o700 },
);
after(() => rmSync(suiteRoot, { recursive: true, force: true }));
let root: string;
let bin: string;
let scratch: string;
let cwd: string;
beforeEach(() => {
	root = mkdtempSync(join(suiteRoot, "case-"));
	bin = join(root, "bin");
	scratch = join(root, "scratch");
	cwd = join(root, "folder with 空格 & 'quotes'");
	for (const dir of [bin, scratch, cwd]) mkdirSync(dir);
	Object.assign(process.env, { HOME: root, PATH: bin, TMPDIR: scratch });
});
afterEach(() => {
	for (const [key, value] of Object.entries(original)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		assert.deepEqual(readdirSync(scratch), [], "a run left temporary files behind");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

function fake(harness: HarnessId, script: string) {
	writeFileSync(join(cwd, "fake.mjs"), script);
	symlinkSync(entry, join(bin, harness));
}

function request(harness: HarnessId, extra: Partial<RunRequest> = {}): RunRequest {
	return { harness, prompt: "test", cwd, timeoutSec: 5, ...extra };
}

function assertAborted(result: Awaited<RunHandle["done"]>, error: string) {
	assert.equal(result.ok, false);
	assert.equal(result.error, error);
	assert.equal(result.exitCode, null);
	assert.equal(result.text, null);
}

describe("starting a CLI", () => {
	it("never resolves a checked relative executable against the member's cwd", () => {
		fake("pi", "console.log('ok')");
		assert.equal(resolveBinary("pi", relative(process.cwd(), bin), root), join(bin, "pi"));
	});

	it("a missing executable returns a stable, stoppable failure", async () => {
		const handle = startRun(request("pi"));
		handle.stop();
		assertAborted(await handle.done, "cannot find pi on PATH");
	});

	it("cleans up after a synchronous spawn exception (argument too long)", async () => {
		fake("opencode", "console.log('unexpected')");
		const result = await startRun(request("opencode", { prompt: "x".repeat(3 * 1024 * 1024) })).done;
		assert.equal(result.ok, false);
		assert.equal(result.exitCode, null);
		assert.match(result.error ?? "", /E2BIG/);
	});

	it("does not echo an invalid argv prompt into a launch diagnostic", async () => {
		fake("opencode", "console.log('unexpected')");
		const result = await startRun(request("opencode", { prompt: "private-test\0prompt" })).done;
		assert.equal(result.ok, false);
		assert.ok(result.error);
		assert.doesNotMatch(result.error, /private-test/);
	});

	it("a missing interpreter cleans up the dsh patch without charging the prompt", async () => {
		writeFileSync(join(bin, "dsh"), `#!${join(root, "missing")}\n`, { mode: 0o700 });
		const result = await startRun(request("dsh")).done;
		assert.match(result.error ?? "", /ENOENT/);
		assert.equal(result.tokens, undefined);
		assert.equal(result.exitCode, null);
	});

	it("returns a result even when no run directory can be created", async () => {
		fake("dsh", "console.log('unexpected')");
		process.env.TMPDIR = join(root, "missing");
		const result = await startRun(request("dsh")).done;
		assert.match(result.error ?? "", /ENOENT/);
		assert.equal(result.exitCode, null);
	});

	for (const [field, value] of [
		["model", null],
		["effort", 3],
		["prompt", {}],
		["cwd", undefined],
		["timeoutSec", "30"],
		["timeoutSec", -1],
		["timeoutSec", 0],
		["timeoutSec", NaN],
		["timeoutSec", Infinity],
		["timeoutSec", 2 ** 31],
	] as const) {
		it(`rejects malformed ${field}=${value} before launch, without throwing`, async () => {
			const req = { ...request("pi"), [field]: value } as RunRequest;
			const handle = startRun(req);
			handle.stop();
			const result = await handle.done;
			assert.equal(result.ok, false);
			assert.match(result.error ?? "", new RegExp(field, "i"));
			assert.equal(result.tokens, undefined);
		});
	}
});

describe("safe invocation", () => {
	const prompt = "--auto 'quoted' $USER ; & * | \"reply\"\n问题 🚀";
	for (const harness of HARNESSES) {
		it(`${harness}: literal prompt, exact working folder, no shell expansion`, async () => {
			fake(
				harness,
				`import { readFileSync } from 'node:fs';
				const args = process.argv.slice(2);
				const answer = JSON.stringify({ args, cwd: process.cwd(), stdin: readFileSync(0, 'utf8') });
				console.log(${harness === "opencode" ? `JSON.stringify({ type: 'text', part: { text: answer } })` : harness === "claude" ? `JSON.stringify({ type: 'result', result: answer })` : "answer"});`,
			);
			const result = await startRun(request(harness, { prompt })).done;
			assert.ok(result.ok, result.error ?? "expected success");
			const data = JSON.parse(result.text ?? "");
			assert.equal(data.cwd, cwd);
			assert.equal(data.stdin, harness === "opencode" ? "" : prompt);
			if (harness === "opencode") assert.deepEqual(data.args.slice(-2), ["--", prompt]);
			else assert.ok(!data.args.includes(prompt));
		});
	}

	for (const [harness, field, value] of [
		["pi", "model", "--approve"],
		["claude", "effort", "--verbose"],
		["opencode", "model", " --auto"],
		["mcode", "effort", "-x"],
		["codex", "effort", 'high"\nother="value'],
		["dsh", "model", "custom\n    other: value"],
	] as const) {
		it(`${harness}: rejects a flag or new setting in ${field}`, async () => {
			const result = await startRun(request(harness, { [field]: value, phase: "plan" })).done;
			assert.match(result.error ?? "", new RegExp(field));
		});
	}

	it("dsh interpolates custom values as a single YAML string, not comments, aliases or settings", () => {
		for (const model of ["name #part", "vendor: model", "on", "*alias", "[x]", "a\nkey: value"]) {
			assert.ok(dshPatch(model).endsWith(`model: ${JSON.stringify(model)}\n`), model);
		}
	});

	it("codex config keeps quotes and backslashes inside the effort value", () => {
		const effort = 'q"\\value';
		const { args } = buildInvocation(request("codex", { effort }), scratch);
		assert.ok(args.includes(`model_reasoning_effort=${JSON.stringify(effort)}`));
	});
});

describe("lifecycle and streams", () => {
	it("reusing the request object does not change the running CLI's identity or token estimate", async () => {
		fake("pi", "console.log('pong')");
		const req = request("pi");
		const handle = startRun(req);
		req.harness = "opencode";
		req.prompt = "a different request";
		const result = await handle.done;
		assert.equal(result.harness, "pi");
		assert.equal(result.text, "pong");
		assert.equal(result.tokens, 2);
	});

	it("retains default selection for whitespace-only options", async () => {
		fake(
			"pi",
			"console.log(process.argv.includes('--model') || process.argv.includes('--thinking') ? 'wrong' : 'ok')",
		);
		const result = await startRun(request("pi", { model: " \t", effort: "\n" })).done;
		assert.equal(result.text, "ok");
		assert.equal(result.model, null);
	});

	it("a child immediately closing stdin cannot crash the parent on a large write", async () => {
		fake("pi", "process.stdout.write('ok')");
		const result = await startRun(request("pi", { prompt: "p".repeat(2 ** 20) })).done;
		assert.equal(result.text, "ok");
	});

	it("matches a small fractional timeout and discards partial output", async () => {
		fake("pi", "process.stdout.write('partial'); setTimeout(() => {}, 2000)");
		const result = await startRun(request("pi", { timeoutSec: 0.12 })).done;
		assertAborted(result, "timed out after 0.12s");
	});

	it("a stop racing the timeout cannot replace the earlier timeout", async (t) => {
		fake("pi", "setTimeout(() => {}, 2000)");
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const handle = startRun(request("pi", { timeoutSec: 1 }));
		t.mock.timers.tick(1000);
		handle.stop();
		t.mock.timers.reset();
		assertAborted(await handle.done, "timed out after 1s");
	});

	it("stop during preview suppresses queued previews but preserves measured usage", async () => {
		fake(
			"dsh",
			`process.stdout.write([
				{type:'status',phase:'step_end',usage:{totalTokens:33}},
				{type:'text',text:'first'}, {type:'text',text:'late'}
			].map(x => JSON.stringify(x)).join('\\n')+'\\n'); setTimeout(() => {}, 2000);`,
		);
		const chunks: string[] = [];
		const handle = startRun(request("dsh"), (text) => {
			chunks.push(text);
			handle.stop();
			handle.stop();
		});
		const result = await handle.done;
		assertAborted(result, "stopped");
		assert.equal(result.tokens, 33);
		assert.deepEqual(chunks, ["first"]);
	});

	it("stopping does not wait for a separate process group that inherited the output pipes", async () => {
		fake(
			"dsh",
			`import { spawn } from 'node:child_process';
			const hold = "const fs = require('node:fs'); setInterval(() => { if (!fs.existsSync('fake.mjs')) process.exit(0) }, 25); setTimeout(() => process.exit(0), 1800)";
			const child = spawn(process.execPath, ['-e', hold], {
				detached: true, stdio: ['ignore','inherit','inherit']
			});
			child.unref();
			console.log(JSON.stringify({type:'text',text:'ready'}));
			setTimeout(() => {}, 2200);`,
		);
		let stoppedAt = 0;
		const handle = startRun(request("dsh"), () => {
			stoppedAt = Date.now();
			handle.stop();
		});
		assertAborted(await handle.done, "stopped");
		assert.ok(Date.now() - stoppedAt < 1200, "waited on inherited stdio");
	});

	it("isolates parallel runs, their temporary files, and immediate duplicate stops", async () => {
		fake(
			"codex",
			`import { readFileSync, writeFileSync } from 'node:fs';
			writeFileSync(process.argv[process.argv.indexOf('-o')+1], readFileSync(0));`,
		);
		const handles = Array.from({ length: 8 }, (_, i) => startRun(request("codex", { prompt: `answer-${i}` })));
		for (const h of handles.slice(0, 4)) {
			h.stop();
			h.stop();
		}
		const results = await Promise.all(handles.map((h) => h.done));
		for (const [i, result] of results.entries()) {
			if (i < 4) assertAborted(result, "stopped");
			else assert.equal(result.text, `answer-${i}`);
		}
	});

	it("decodes fragmented UTF-8 on both streams, including a final unterminated JSON line", async () => {
		fake(
			"dsh",
			`const data = Buffer.from('{"type":"text","text":"🚀"}');
			const err = Buffer.from('提示');
			process.stdout.write(data.subarray(0,-4)); process.stderr.write(err.subarray(0,2));
			setTimeout(() => {
				process.stdout.write(data.subarray(-4)); process.stderr.write(err.subarray(2));
				process.exitCode = 2;
			}, 12);`,
		);
		const result = await startRun(request("dsh")).done;
		assert.equal(result.text, "🚀");
		assert.equal(result.error, "提示");
		assert.equal(result.exitCode, 2);
	});
});

describe("output limits", () => {
	it("bounds noisy stderr, retaining the useful end and bounding the raw preview", async () => {
		fake("pi", "process.stderr.write('x'.repeat(2**20)+'final diagnostic'); process.exitCode=4;");
		let preview = 0;
		const result = await startRun(request("pi"), (text) => {
			preview += text.length;
		}).done;
		assert.equal(result.exitCode, 4);
		assert.ok(result.error);
		assert.ok(result.error.endsWith("final diagnostic"));
		assert.ok(result.error.length <= 65536);
		assert.ok(preview <= 65536);
	});

	it("fails closed on an oversized unterminated answer, never returning truncated success", async () => {
		fake("pi", "process.stdout.write('x'.repeat(8*1024*1024+1));");
		const result = await startRun(request("pi")).done;
		assert.equal(result.ok, false);
		assert.match(result.error ?? "", /limit/i);
		assert.equal(result.text, null);
	});

	it("caps the combined streamed answer, not just the size of each event", async () => {
		fake(
			"dsh",
			`console.log(JSON.stringify({type:'status',phase:'step_end',usage:{totalTokens:80}}));
			const line = JSON.stringify({type:'text',text:'a'.repeat(8192)})+'\\n';
			process.stdout.on('error', () => {});
			process.stdout.write(line.repeat(1025));`,
		);
		const result = await startRun(request("dsh")).done;
		assert.equal(result.ok, false);
		assert.match(result.error ?? "", /limit/i);
		assert.equal(result.tokens, 80);
		assert.equal(result.text, null);
	});

	it("does not confuse a long sequence of small JSONL events with one oversized answer", async () => {
		fake(
			"dsh",
			`const line = JSON.stringify({type:'session',data:'x'.repeat(8192)})+'\\n';
			process.stdout.write(line.repeat(1025));
			console.log(JSON.stringify({type:'final',text:'ok'}));`,
		);
		const result = await startRun(request("dsh")).done;
		assert.equal(result.text, "ok");
	});

	it("does not follow a symlink instead of a Codex last-message file", async () => {
		writeFileSync(join(cwd, "unrelated"), "not an answer");
		fake(
			"codex",
			`import { symlinkSync } from 'node:fs';
			symlinkSync(process.cwd()+'/unrelated', process.argv[process.argv.indexOf('-o')+1]);`,
		);
		const result = await startRun(request("codex")).done;
		assert.equal(result.ok, false);
		assert.equal(result.text, null);
	});

	it("bounds Codex last-message before reading the file", async () => {
		fake(
			"codex",
			`import { writeFileSync, truncateSync } from 'node:fs';
			const out = process.argv[process.argv.indexOf('-o')+1];
			writeFileSync(out,'first'); truncateSync(out,8*1024*1024+1);`,
		);
		const result = await startRun(request("codex")).done;
		assert.equal(result.ok, false);
		assert.equal(result.text, null);
	});
});
