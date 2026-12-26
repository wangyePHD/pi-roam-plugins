import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Launch } from "../cli.ts";
import { Manager } from "../manager.ts";
import type { Job, Op } from "../protocol.ts";

const create = "/autoresearch create minimize loss";
const pause = "/autoresearch pause";
const resume = "/autoresearch resume";
const shutdown = [pause, "abort", "close"];
async function setup(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "bridge-qa2-"));
	let manager: Manager | undefined;
	t.after(async () => {
		try {
			await manager?.close();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
	const cwd = join(root, "repo");
	mkdirSync(cwd);
	const git = (...args: string[]) =>
		execFileSync("/usr/bin/git", args, {
			cwd,
			env: {
				HOME: root,
				PATH: "/usr/bin:/bin",
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_ALLOW_PROTOCOL: "",
				GIT_TERMINAL_PROMPT: "0",
			},
		});
	git("init", "-q", "--template=");
	writeFileSync(join(cwd, "seed"), "seed");
	git("add", "seed");
	git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "seed");
	const calls: string[] = [];
	const boards: { id: string; revision: number | undefined; blocks: unknown[] }[] = [];
	const usage = { cost: 0, tokens: { total: 0 } };
	let emit: Launch["onEvent"] = () => assert.fail("not spawned");
	const bridge = new Manager(
		join(root, "jobs"),
		async (id, blocks, revision) => boards.push({ id, blocks, revision }),
		undefined,
		(opts) => {
			assert.equal(opts.research, true);
			emit = opts.onEvent;
			return {
				pid: undefined,
				async close() {
					calls.push("close");
				},
				async request(type, fields = {}) {
					calls.push(type === "prompt" ? String(fields.message) : type);
					switch (type) {
						case "get_commands":
							return {
								data: {
									commands: [
										{ name: "autoresearch", source: "extension" },
										{ name: "skill:autoresearch-create", source: "skill" },
									],
								},
							};
						case "get_state":
							return {
								data: {
									model: { id: "mock", provider: "local" },
									sessionFile: join(opts.dir, "mock.jsonl"),
									isStreaming: false,
									isCompacting: false,
								},
							};
						case "get_session_stats":
							return { data: usage };
						case "prompt":
							return { data: { disposition: "handled" } };
						case "abort":
							return {};
						default:
							throw Error(type);
					}
				},
			};
		},
	);
	manager = bridge;
	const { id, work } = (await bridge.run(
		{ op: "start", mode: "research", prompt: "minimize loss", budget: 1 },
		cwd,
	)) as Job;
	assert.deepEqual(calls, ["get_commands", "get_state", "get_session_stats", create]);
	calls.length = 0;
	const run = (op: Op) =>
		bridge.run({ op, id, prompt: "continue" }, cwd) as Promise<Pick<Job, "state" | "cost" | "tokens">>;
	return { id, work, calls, boards, usage, emit, run };
}

test("research delegates continuation to the extension; explicit pause, resume and stop are ordered", async (t) => {
	const { calls, emit, run } = await setup(t);
	emit({ type: "agent_start" });
	emit({ type: "agent_end" });
	emit({ type: "agent_settled" });
	await flush();
	assert.equal((await run("status")).state, "idle");
	await assert.rejects(run("send"));
	await assert.rejects(run("resume"));
	assert.deepEqual(calls, ["get_session_stats"]);
	emit({ type: "agent_start" });
	assert.equal((await run("pause")).state, "paused");
	assert.deepEqual(calls.splice(1), [pause, "abort", "get_state"]);
	await assert.rejects(run("send"));
	await run("resume");
	emit({ type: "agent_start" });
	assert.equal((await run("status")).state, "running");
	assert.equal((await run("stop")).state, "stopped");
	emit({ type: "agent_settled" });
	await flush();
	await run("stop");
	await assert.rejects(run("resume"));
	assert.deepEqual(calls, ["get_session_stats", resume, ...shutdown]);
});

test("research publishes experiment points with revision chaining and shuts down at exact budget", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
	const { id, work, calls, boards, usage, emit, run } = await setup(t);
	mkdirSync(join(work, ".auto"));
	writeFileSync(join(work, ".auto/log.jsonl"), '{"run":1,"metricName":"loss","metric":0.25,"status":"keep"}\n');
	t.mock.timers.setTime(Date.now() + 16000);
	usage.cost = 0.5;
	emit({ type: "agent_start" });
	emit({ type: "agent_settled" });
	await flush();
	assert.equal(boards.length, 2);
	assert.ok(boards[1]?.blocks.some((b) => JSON.stringify(b).includes("[[1,0.25]]")));
	usage.cost = 1;
	usage.tokens.total = 123;
	emit({ type: "agent_start" });
	emit({ type: "agent_settled" });
	await flush();
	const job = await run("status");
	assert.deepEqual([job.state, job.cost, job.tokens], ["budget", 1, 123]);
	await assert.rejects(run("resume"));
	await assert.rejects(run("recover"));
	assert.deepEqual(calls, ["get_session_stats", "get_session_stats", ...shutdown]);
	assert.deepEqual(
		boards.map((b) => [b.id, b.revision]),
		[undefined, 1, 2].map((rev) => [`pi-${id}`, rev]),
	);
	assert.match(JSON.stringify(boards.at(-1)?.blocks), /budget/);
});

test("rejected premature resume must not terminate a starting research job", async (t) => {
	const { run, calls } = await setup(t);
	assert.equal((await run("status")).state, "starting");
	await assert.rejects(run("resume"));
	assert.equal((await run("status")).state, "starting");
	assert.deepEqual(calls, []);
});
