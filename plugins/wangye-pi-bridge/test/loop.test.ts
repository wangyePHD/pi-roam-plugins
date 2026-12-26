import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const source = join(homedir(), ".pi/agent/npm/node_modules/pi-autoresearch/extensions/pi-autoresearch");
const cli = "/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent";

// Load the unmodified tools in a fresh process, without booting a model or loading Pi settings.
if (process.argv[2] === "--offline-loop") {
	await runLoop();
} else {
	test(
		"AutoResearch: baseline, keep improvement, restore after regression",
		{
			skip:
				existsSync(join(source, "index.ts")) && existsSync(cli)
					? false
					: "requires local pi-autoresearch and Pi CLI",
		},
		() => {
			const root = mkdtempSync(join(tmpdir(), "pi-loop-"));
			try {
				const cwd = join(root, "repo");
				mkdirSync(cwd);
				cpSync(source, join(root, "extension"), { recursive: true });
				const deps = join(root, "node_modules");
				mkdirSync(join(deps, "@earendil-works"), { recursive: true });
				symlinkSync(cli, join(deps, "@earendil-works/pi-coding-agent"));
				for (const pkg of ["@earendil-works/pi-ai", "@earendil-works/pi-tui", "typebox"])
					symlinkSync(join(cli, "node_modules", pkg), join(deps, pkg));
				const worker = join(root, "worker.ts");
				cpSync(import.meta.filename, worker);
				writeFileSync(join(root, "package.json"), '{"type":"module"}');
				execFileSync(process.execPath, [worker, "--offline-loop"], {
					cwd,
					timeout: 30000,
					env: {
						HOME: root,
						TMPDIR: root,
						PI_CODING_AGENT_DIR: join(root, "agent"),
						PATH: "/usr/bin:/bin",
						GIT_CONFIG_NOSYSTEM: "1",
						GIT_CONFIG_GLOBAL: "/dev/null",
						GIT_ALLOW_PROTOCOL: "",
						GIT_TERMINAL_PROMPT: "0",
					},
				});
			} finally {
				rmSync(root, { recursive: true, force: true });
			}
		},
	);
}

async function runLoop() {
	const cwd = process.cwd();
	assert.equal(cwd, join(import.meta.dirname, "repo"));
	const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
	git("init", "-q");
	git("config", "user.name", "Fixture");
	git("config", "user.email", "fixture@example.invalid");
	writeFileSync("score", "10");
	git("add", "score");
	git("commit", "-qm", "seed");
	const entry = join(cwd, "../extension/index.ts");
	const { default: register } = await import(entry);
	type Tool = { name: string; execute: (...args: unknown[]) => Promise<unknown> };
	const tools = new Map<string, Tool>();
	const entries: unknown[] = [];
	const noop = () => {};
	register({
		registerTool: (tool: Tool) => tools.set(tool.name, tool),
		on: noop,
		getActiveTools: () => [],
		setActiveTools: noop,
		registerCommand: noop,
		registerShortcut: noop,
		appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
		async exec(cmd: string, args: string[]) {
			assert.equal(cmd, "git");
			const { stdout, stderr, status } = spawnSync(cmd, args, { encoding: "utf8" });
			return { stdout, stderr, code: status, killed: false };
		},
	});
	const ctx = { cwd, hasUI: false, sessionManager: { getSessionId: () => "fixture", getBranch: () => entries } };
	async function call(name: string, params: Record<string, unknown>) {
		const tool = tools.get(name);
		assert.ok(tool);
		await tool.execute(name, params, undefined, undefined, ctx);
	}
	await call("experiment_set", { name: "fixture", metric_name: "score", direction: "lower" });
	const measure = (description: string) =>
		call("experiment", { description, command: 'echo "METRIC score=$(cat score)"', timeout_seconds: 5 });
	await measure("baseline");
	const baseline = git("rev-parse", "HEAD");
	writeFileSync("score", "5");
	await measure("improvement");
	const best = git("rev-parse", "HEAD");
	assert.notEqual(best, baseline);
	assert.equal(git("show", "HEAD:score"), "5");
	writeFileSync("score", "8");
	await measure("regression");
	assert.equal(git("rev-parse", "HEAD"), best);
	assert.equal(readFileSync("score", "utf8"), "5");
	assert.equal(git("status", "--porcelain"), "");
	const rows = readFileSync(".auto/log.jsonl", "utf8")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line))
		.filter((row) => row.status);
	assert.deepEqual(
		rows.map((row) => [row.description, row.metric, row.status]),
		[
			["baseline", 10, "keep"],
			["improvement", 5, "keep"],
			["regression", 8, "discard"],
		],
	);
}
