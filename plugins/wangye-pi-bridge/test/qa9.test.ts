import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Launch, Port } from "../cli.ts";
import { Manager } from "../manager.ts";
import type { Command } from "../protocol.ts";

function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "qa9-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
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
	git("-c", "user.name=fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "seed", "--allow-empty");
	const ports: Launch[] = [];
	const closed: Launch[] = [];
	const busy: number[] = [];
	const hooks = { before: async (_type: string) => {}, failSpawn: false };
	function spawn(o: Launch): Port {
		if (hooks.failSpawn) throw Error("spawn failed");
		ports.push(o);
		const sessionFile = o.session ?? join(o.dir, "fixture.jsonl");
		if (!o.probe && !o.session) writeFileSync(sessionFile, "");
		return {
			pid: undefined,
			async request(type) {
				await hooks.before(type);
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
								model: { provider: "fake", id: "test" },
								sessionFile,
								isStreaming: false,
								isCompacting: false,
							},
						};
					case "get_session_stats":
						return { data: { cost: 0, tokens: { total: 0 } } };
					case "prompt":
						return { data: { disposition: "handled" } };
					case "abort":
						return { data: {} };
					default:
						throw Error(type);
				}
			},
			async close() {
				closed.push(o);
			},
		};
	}
	const m = new Manager(
		join(root, "jobs"),
		async () => 1,
		(n) => busy.push(n),
		spawn,
	);
	t.after(async () => {
		await m.close();
		for (const r of m.runs.values()) {
			clearInterval(r.timer);
			clearTimeout(r.deadline);
		}
	});
	const run = (cmd: Command) => m.run(cmd, cwd);
	const start = async () => ((await run({ op: "start", prompt: "fixture" })) as { id: string }).id;
	async function failed() {
		const id = await start();
		ports[0].onExit("exit");
		await m.runs.get(id)?.stop;
		return id;
	}
	function block(type: string) {
		const entered = Promise.withResolvers<void>(),
			release = Promise.withResolvers<void>();
		hooks.before = async (name) => {
			if (name === type) {
				entered.resolve();
				await release.promise;
			}
		};
		return { entered: entered.promise, release: release.resolve };
	}
	return { m, ports, closed, busy, hooks, run, start, failed, block };
}

test("Manager reserves all three slots before clone and releases one on stop", async (t) => {
	const { start, run, ports, closed, busy } = fixture(t);
	const first = Promise.all([start(), start(), start()]);
	await assert.rejects(start(), /三个/);
	const [id] = await first;
	assert.equal(ports.length, 3);
	await Promise.all([run({ op: "stop", id }), run({ op: "stop", id })]);
	assert.equal(closed.length, 1);
	await start();
	assert.equal(ports.length, 4);
	assert.equal(Math.max(...busy), 3);
});

test("Manager stop during clone prevents launch", async (t) => {
	const { m, start, run, ports, busy } = fixture(t);
	const pending = assert.rejects(start());
	const [id] = m.runs.keys();
	await run({ op: "stop", id });
	await pending;
	assert.equal(ports.length, 0);
	assert.equal(busy.at(-1), 0);
	assert.equal(m.runs.get(id)?.j.state, "stopped");
});

test("Manager refuses overlapping send and closes exactly once on prompt failure", async (t) => {
	const { start, run, hooks, block, closed, busy, m } = fixture(t);
	const id = await start();
	const gate = block("prompt");
	const send = run({ op: "send", id, prompt: "one" });
	await gate.entered;
	const second = assert.rejects(run({ op: "send", id, prompt: "two" }));
	gate.release();
	await Promise.all([send, second]);
	hooks.before = async (type) => {
		if (type === "prompt") throw Error("failed prompt");
	};
	await assert.rejects(run({ op: "send", id, prompt: "three" }), /failed prompt/);
	await m.close();
	await m.close();
	await assert.rejects(start());
	assert.equal(closed.length, 1);
	assert.equal(busy.at(-1), 0);
});

test("Manager delayed pause response cannot overwrite terminal stop", async (t) => {
	const { start, run, block, m } = fixture(t);
	const id = await start();
	const gate = block("get_state");
	const pause = assert.rejects(run({ op: "pause", id }));
	await gate.entered;
	const stop = run({ op: "stop", id });
	gate.release();
	await Promise.all([pause, stop]);
	assert.equal(m.runs.get(id)?.j.state, "stopped");
});

test("Manager stop wins over concurrent recovery before spawn", async (t) => {
	const { failed, run, ports, m } = fixture(t);
	const id = await failed();
	const recovery = run({ op: "recover", id });
	const stop = run({ op: "stop", id });
	const [result] = await Promise.allSettled([recovery, stop]);
	await stop;
	assert.equal(ports.length, 1);
	assert.equal(result.status, "rejected");
	assert.equal(m.runs.get(id)?.j.state, "stopped");
});

test("Manager ignores delayed callbacks from previous port after recovery", async (t) => {
	const { failed, run, ports, m } = fixture(t);
	const id = await failed();
	await run({ op: "recover", id });
	ports[0].onEvent({ type: "agent_start" });
	ports[0].onExit("late exit");
	assert.equal(m.runs.get(id)?.j.state, "paused");
});

test("Manager failed recovery spawn leaves no live deadline after close", async (t) => {
	const { failed, run, m, hooks } = fixture(t);
	const id = await failed();
	hooks.failSpawn = true;
	await assert.rejects(run({ op: "recover", id }), /spawn failed/);
	await m.close();
	const timer = m.runs.get(id)?.deadline;
	// Node 26 keeps hasRef() true even after clearTimeout.
	if (timer) assert.equal(Reflect.get(timer, "_destroyed"), true, "recovery deadline remains scheduled");
});

test("Manager close releases an outstanding probe and removes its temporary directory", async (t) => {
	const { m, run, block, ports, closed } = fixture(t);
	const gate = block("get_commands");
	const probe = Promise.allSettled([run({ op: "probe" })]);
	await gate.entered;
	await assert.rejects(run({ op: "probe" }));
	const closing = m.close();
	let ended = false;
	void closing.then(() => {
		ended = true;
	});
	await new Promise<void>((resolve) => setImmediate(resolve));
	const leaked = ended && (!closed.includes(ports[0]) || existsSync(ports[0].work));
	gate.release();
	await Promise.all([closing, probe]);
	assert.equal(leaked, false, "close resolved with live probe");
	assert.equal(closed.length, 1);
	assert.equal(existsSync(ports[0].work), false);
});
