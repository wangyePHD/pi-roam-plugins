import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Launch, Port } from "../cli.ts";
import { Manager } from "../manager.ts";
import type { Job } from "../protocol.ts";

function fixture(t: TestContext) {
	const tmp = realpathSync(mkdtempSync(join(tmpdir(), "qa3-")));
	const root = join(tmp, "jobs"),
		cwd = join(tmp, "repo");
	const managers: Manager[] = [];
	t.after(async () => {
		for (const m of managers) await m.close();
		rmSync(tmp, { recursive: true, force: true });
	});
	mkdirSync(cwd);
	function git(...args: string[]) {
		execFileSync("/usr/bin/git", args, {
			cwd,
			env: {
				PATH: "/usr/bin:/bin",
				HOME: tmp,
				GIT_CONFIG_NOSYSTEM: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_ALLOW_PROTOCOL: "file",
			},
		});
	}
	git("init", "-q", "--template=", "--initial-branch=main");
	git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "seed");
	const ports: { o: Launch; file: string; messages: unknown[]; closed: number; gate?: Promise<void> }[] = [];
	function spawn(o: Launch): Port {
		const file = o.session ?? join(o.dir, "mock.jsonl");
		if (!o.session) writeFileSync(file, "{}\n", { flag: "wx" });
		ports.push({ o, file, messages: [], closed: 0 });
		const p = ports[ports.length - 1];
		return {
			pid: undefined,
			async close() {
				p.closed++;
			},
			async request(type, fields) {
				if (type === "get_state") return { data: { model: { id: "mock", provider: "test" }, sessionFile: file } };
				if (type === "get_session_stats") return { data: { tokens: { total: 42 }, cost: 0.25 } };
				if (type === "get_commands")
					return {
						data: {
							commands: [
								{ name: "autoresearch", source: "extension" },
								{ name: "skill:autoresearch-create", source: "skill" },
							],
						},
					};
				if (type === "prompt") {
					p.messages.push(fields?.message);
					await p.gate;
					return { data: { disposition: "handled" } };
				}
				assert.equal(type, "abort");
				return {};
			},
		};
	}
	function boot() {
		const m = new Manager(
			root,
			async () => 1,
			() => {},
			spawn,
		);
		managers.push(m);
		return m;
	}
	const m = boot();
	const start = (mode: Job["mode"] = "cli") =>
		m.run({ op: "start", mode, prompt: "synthetic goal" }, cwd) as Promise<Pick<Job, "id" | "work">>;
	return { tmp, cwd, root, ports, m, boot, start };
}

test("restart never auto-launches; research recovery binds original session and pauses without replay", async (t) => {
	const { m, start, boot, cwd, ports, tmp } = fixture(t);
	const { id } = await start("research");
	await m.close();
	const next = boot();
	assert.equal(ports.length, 1);
	assert.partialDeepStrictEqual(await next.run({ op: "status", id }, cwd), {
		state: "interrupted",
		cost: 0.25,
		tokens: 42,
	});
	await assert.rejects(next.run({ op: "recover", id }, tmp));
	assert.equal(ports.length, 1);
	assert.partialDeepStrictEqual(await next.run({ op: "recover", id }, cwd), { state: "paused" });
	assert.equal(ports[1].o.session, ports[0].file);
	assert.equal(ports[1].o.work, ports[0].o.work);
	assert.deepEqual(ports[1].messages, ["/autoresearch pause"]);
	await next.run({ op: "stop", id }, cwd);
	await next.close();
	await assert.rejects(boot().run({ op: "recover", id }, cwd));
	assert.equal(ports.length, 2);
});

test("disconnect fails only its own job; work, answers and stop are isolated", async (t) => {
	const { m, start, cwd, ports } = fixture(t);
	const a = await start(),
		b = await start();
	assert.notEqual(a.work, b.work);
	assert.notEqual(ports[0].o.dir, ports[1].o.dir);
	ports[0].o.onEvent({
		type: "message_end",
		message: { role: "assistant", content: [{ type: "text", text: "only A" }] },
	});
	ports[0].o.onExit("EOF");
	await assert.rejects(m.run({ op: "send", id: a.id, prompt: "offline" }, cwd));
	assert.partialDeepStrictEqual(await m.run({ op: "results", id: a.id }, cwd), {
		answer: "only A",
		job: { state: "failed" },
	});
	assert.partialDeepStrictEqual(await m.run({ op: "results", id: b.id }, cwd), { answer: "", job: { state: "idle" } });
	await m.run({ op: "send", id: b.id, prompt: "only B" }, cwd);
	assert.deepEqual(ports[1].messages, ["synthetic goal", "only B"]);
	assert.equal(ports[1].closed, 0);
	await m.run({ op: "recover", id: a.id }, cwd);
	assert.equal(ports[0].closed, 1);
	assert.deepEqual(ports[2].messages, []);
});

test("a disconnected port cannot terminate its replacement", async (t) => {
	const { m, start, cwd, ports } = fixture(t);
	const { id } = await start();
	ports[0].o.onExit("disconnect");
	await new Promise<void>((resolve) => setImmediate(resolve));
	await m.run({ op: "recover", id }, cwd);
	ports[0].o.onExit("late close");
	assert.partialDeepStrictEqual(await m.run({ op: "status", id }, cwd), { state: "paused" });
});

test("in-flight send locks only its own job; stop wins over delayed acknowledgement", async (t) => {
	const { m, start, cwd, ports } = fixture(t);
	const { id } = await start(),
		b = await start();
	let release!: () => void;
	ports[0].gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const sending = m.run({ op: "send", id, prompt: "first" }, cwd);
	try {
		await assert.rejects(m.run({ op: "pause", id }, cwd), /操作进行中/);
		await m.run({ op: "send", id: b.id, prompt: "parallel" }, cwd);
		await m.run({ op: "stop", id }, cwd);
	} finally {
		release();
		await assert.rejects(sending);
	}
	assert.partialDeepStrictEqual(await m.run({ op: "status", id }, cwd), { state: "stopped" });
	assert.equal(ports[0].closed, 1);
});

test("project escape and tampered snapshot cannot launch", async (t) => {
	const { m, tmp, cwd, root, start, boot, ports } = fixture(t);
	symlinkSync(tmp, join(cwd, "escape"));
	for (const project of ["..", tmp, "escape"])
		await assert.rejects(m.run({ op: "start", project, prompt: "test" }, cwd), /项目/);
	assert.equal(ports.length, 0);
	const { id } = await start();
	await m.close();
	const file = join(root, id, "state.json");
	const snapshot = JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify({ ...snapshot, work: cwd }));
	assert.deepEqual(await boot().run({ op: "list" }, cwd), []);
	writeFileSync(file, JSON.stringify({ ...snapshot, session: "../other.jsonl" }));
	writeFileSync(join(root, id, "other.jsonl"), "{}");
	await assert.rejects(boot().run({ op: "recover", id }, cwd));
	assert.equal(ports.length, 1);
});

for (const kind of ["symlink", "hardlink"])
	test(`recovery rejects ${kind} to another job's session before spawn`, async (t) => {
		const { m, start, cwd, ports, boot } = fixture(t);
		const { id } = await start();
		await start();
		await m.close();
		rmSync(ports[0].file);
		(kind === "symlink" ? symlinkSync : linkSync)(ports[1].file, ports[0].file);
		await assert.rejects(boot().run({ op: "recover", id }, cwd));
		assert.equal(ports.length, 2);
	});
