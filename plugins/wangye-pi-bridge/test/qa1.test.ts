import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Launch, Port } from "../cli.ts";
import { Manager } from "../manager.ts";
import type { Command, Event, Job } from "../protocol.ts";

class Fake implements Port {
	readonly pid = undefined;
	readonly options: Launch;
	readonly prompts: unknown[] = [];
	closed = 0;
	aborts = 0;
	cost = 0.1;
	fail = false;
	gate?: Promise<void>;
	constructor(o: Launch) {
		this.options = o;
		assert.equal(o.research, false);
	}
	async request(type: string, fields: Event = {}): Promise<Event> {
		switch (type) {
			case "get_state": {
				const sessionFile = this.options.session ?? join(this.options.dir, "mock.jsonl");
				if (!this.options.session) writeFileSync(sessionFile, "{}\n");
				return {
					data: { model: { provider: "mock", id: "unit" }, sessionFile, isStreaming: false, isCompacting: false },
				};
			}
			case "get_session_stats":
				return { data: { tokens: { total: 42 }, cost: this.cost } };
			case "prompt":
				this.prompts.push(fields.message);
				await this.gate;
				if (this.fail) throw Error("mock failure");
				return { data: { disposition: "started" } };
			case "abort":
				this.aborts++;
				await this.gate;
				return { data: {} };
			default:
				throw Error(type);
		}
	}
	async close() {
		this.closed++;
	}
}
function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "qa1-"));
	let manager: Manager | undefined;
	t.after(async () => {
		try {
			await manager?.close();
		} finally {
			rmSync(base, { recursive: true, force: true });
		}
	});
	const cwd = join(base, "repo");
	mkdirSync(cwd);
	const git = (...args: string[]) =>
		execFileSync(
			"/usr/bin/git",
			["-c", "core.hooksPath=/dev/null", "-c", "user.name=QA", "-c", "user.email=qa@example.invalid", ...args],
			{
				cwd,
				env: {
					PATH: "/usr/bin:/bin",
					HOME: base,
					GIT_CONFIG_GLOBAL: "/dev/null",
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_ALLOW_PROTOCOL: "file",
				},
			},
		);
	git("init", "-q", "--template=", "-b", "main");
	writeFileSync(join(cwd, "sample"), "original");
	git("add", "sample");
	git("commit", "-qm", "fixture");
	const ports: Fake[] = [];
	const counts: number[] = [];
	const instance = new Manager(
		join(base, "jobs"),
		async () => assert.fail("unexpected publish"),
		(n) => counts.push(n),
		(o) => {
			const p = new Fake(o);
			ports.push(p);
			return p;
		},
	);
	manager = instance;
	const run = (cmd: Command) => instance.run(cmd, cwd);
	const start = () => run({ op: "start", prompt: "  secret-goal  " }) as Promise<Job>;
	const status = (id: string) => run({ op: "status", id }) as Promise<Job>;
	return { ports, counts, run, start, status, manager, cwd };
}
test("CLI: isolated checkout, event ordering, bounded logs, error retry, pause and stop", async (t) => {
	const { ports, run, start, status, cwd, counts } = fixture(t);
	const job = await start();
	const { id, work } = job;
	const p = ports[0];
	const emit = p.options.onEvent;
	assert.equal(job.state, "starting");
	assert.equal(job.model, "mock/unit");
	assert.equal(job.tokens, 42);
	assert.deepEqual(p.prompts, ["secret-goal"]);
	writeFileSync(join(work, "sample"), "changed");
	assert.equal(readFileSync(join(cwd, "sample"), "utf8"), "original");
	emit({ type: "agent_start" });
	emit({
		type: "message_end",
		message: {
			role: "assistant",
			content: [
				{ type: "text", text: "one" },
				{ type: "thinking", thinking: "hidden" },
				{ type: "text", text: "two" },
			],
		},
	});
	emit({ type: "agent_end" });
	assert.equal((await status(id)).state, "running");
	await assert.rejects(run({ op: "send", id, prompt: "busy" }));
	emit({ type: "agent_settled" });
	await flush();
	assert.equal((await status(id)).state, "idle");
	assert.equal(((await run({ op: "results", id })) as { answer: string }).answer, "one\ntwo");
	for (const op of ["status", "list", "logs"] as const)
		assert.doesNotMatch(JSON.stringify(await run({ op, id })), /secret-goal|hidden|one\\ntwo|mock.jsonl/);
	assert.doesNotMatch(readFileSync(join(dirname(work), "state.json"), "utf8"), /secret-goal|hidden|one\\ntwo/);
	for (let i = 0; i < 65; i++) emit({ type: "tool_execution_end", toolName: `tool-${i}`, result: "private" });
	emit({ type: "extension_ui_request", method: "notify", notifyType: "warning", message: "private" });
	const { events } = (await run({ op: "logs", id })) as { events: string[] };
	assert.equal(events.length, 60);
	assert.match(events.at(-1) ?? "", /warning/);
	assert.match(events.join(" "), /tool-64/);
	assert.doesNotMatch(events.join(" "), /private|tool-0\b/);
	for (const prompt of ["/login", " !cmd", " "]) await assert.rejects(run({ op: "send", id, prompt }));
	await run({ op: "send", id, prompt: "next" });
	emit({ type: "agent_start" });
	emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "private" } });
	emit({ type: "agent_settled" });
	await flush();
	assert.equal((await status(id)).state, "error");
	assert.doesNotMatch((await status(id)).reason, /private/);
	await run({ op: "send", id, prompt: "retry" });
	emit({ type: "agent_start" });
	await run({ op: "pause", id });
	assert.equal(p.aborts, 1);
	assert.equal((await status(id)).state, "paused");
	await assert.rejects(run({ op: "resume", id }));
	await run({ op: "send", id, prompt: "again" });
	assert.deepEqual(p.prompts, ["secret-goal", "next", "retry", "again"]);
	await Promise.all([run({ op: "stop", id }), run({ op: "stop", id })]);
	emit({ type: "agent_start" });
	assert.equal((await status(id)).state, "stopped");
	assert.equal(p.closed, 1);
	assert.equal(counts.at(-1), 0);
	await assert.rejects(run({ op: "send", id, prompt: "late" }));
});
test("CLI: count pending starts, release slot on exit, recover without prompt replay", async (t) => {
	const { run, start, ports, status, manager, counts } = fixture(t);
	const pending = Promise.all([start(), start(), start()]);
	await assert.rejects(start(), /三个/);
	const jobs = await pending;
	assert.equal(new Set(jobs.map((j) => j.work)).size, 3);
	const { id, work } = jobs[0];
	const old = ports.find((p) => p.options.work === work);
	assert.ok(old);
	old.options.onExit("mock");
	await flush();
	assert.equal((await status(id)).state, "failed");
	assert.equal(old.closed, 1);
	await run({ op: "recover", id });
	assert.equal((await status(id)).state, "paused");
	assert.deepEqual(ports[3].prompts, []);
	assert.equal(ports[3].options.session, join(old.options.dir, "mock.jsonl"));
	await manager.close();
	assert.equal(counts.at(-1), 0);
	assert.ok(ports.every((p) => p.closed === 1));
	await assert.rejects(start());
});
test("CLI: rejected prompt closes port; in-flight send excludes competing sends", async (t) => {
	const { run, start, ports, status } = fixture(t);
	const { id } = await start();
	const p = ports[0];
	p.options.onEvent({ type: "agent_settled" });
	await flush();
	const gate = Promise.withResolvers<void>();
	p.gate = gate.promise;
	p.fail = true;
	const first = run({ op: "send", id, prompt: "first" });
	try {
		await assert.rejects(run({ op: "send", id, prompt: "second" }), /操作进行中/);
	} finally {
		gate.resolve();
	}
	await assert.rejects(first, /mock failure/);
	assert.deepEqual(p.prompts, ["secret-goal", "first"]);
	assert.equal(p.closed, 1);
	assert.equal((await status(id)).state, "failed");
});
test("CLI: rejecting a second prompt before agent_start preserves first request", async (t) => {
	const { run, start, ports, status } = fixture(t);
	const { id } = await start();
	await assert.rejects(run({ op: "send", id, prompt: "duplicate" }));
	assert.equal((await status(id)).state, "starting");
	assert.equal(ports[0].closed, 0);
});
test("CLI: stop wins over pending pause", async (t) => {
	const { run, start, ports, status } = fixture(t);
	const { id } = await start();
	const p = ports[0];
	p.options.onEvent({ type: "agent_start" });
	const gate = Promise.withResolvers<void>();
	p.gate = gate.promise;
	const pause = assert.rejects(run({ op: "pause", id }));
	const stop = run({ op: "stop", id });
	gate.resolve();
	await Promise.all([pause, stop]);
	assert.equal((await status(id)).state, "stopped");
	assert.equal(p.closed, 1);
});
test("CLI: cumulative usage at budget stops port", async (t) => {
	const { start, ports, status } = fixture(t);
	const { id, budget } = await start();
	const p = ports[0];
	p.cost = budget;
	p.options.onEvent({ type: "agent_settled" });
	await flush();
	assert.equal((await status(id)).state, "budget");
	assert.equal(p.closed, 1);
});
