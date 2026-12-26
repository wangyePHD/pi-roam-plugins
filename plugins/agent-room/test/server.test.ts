// The room kind on the server: configure edits the state, start orchestrates the lead's plan → assigned members →
// review → (one ask round →) summary, stop marks the running ones stopped, and each role gets the ticks it may.
// The runner is injected (`setRunner`) so no test spawns a real CLI.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, isChordError, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { HarnessId, RunRequest, RunResult } from "../runner.ts";
import agentRoomServer, { type Runner, setRunner } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof RoomKind>;

function member(overrides: Partial<RoomMember> & { id: string }): RoomMember {
	return {
		harness: "claude",
		model: "",
		role: "",
		instruction: "",
		write: false,
		cwd: "",
		lead: false,
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		costUsd: 0,
		tokens: 0,
		...overrides,
	};
}

type FakeRun = {
	req: RunRequest;
	handle: { done: Promise<RunResult>; stop(): void; stopped: boolean };
	resolve(result: RunResult): void;
};

function installFakeRunner() {
	const requests: RunRequest[] = [];
	const runs: FakeRun[] = [];
	const fake: Runner = (req) => {
		requests.push(req);
		let resolve!: (result: RunResult) => void;
		const done = new Promise<RunResult>((res) => {
			resolve = res;
		});
		const handle = {
			stopped: false,
			stop() {
				handle.stopped = true;
				resolve({
					ok: false,
					harness: req.harness,
					model: req.model ?? null,
					text: null,
					error: "stopped",
					exitCode: null,
					durationMs: 0,
					costUsd: 0,
				});
			},
			done,
		};
		runs.push({ req, handle, resolve });
		return handle;
	};
	setRunner(fake);
	return { requests, runs };
}

let fake: ReturnType<typeof installFakeRunner>;

beforeEach(async () => {
	fake = installFakeRunner();
	k = await kindServer({ name: agentRoomPlugin.name, root: ROOT, server: agentRoomServer }, RoomKind, context);
});
afterEach(() => k.close());

async function waitFor(check: () => boolean, what: string): Promise<void> {
	for (let i = 0; i < 500; i++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail(`gave up waiting for ${what}`);
}

function okRun(harness: HarnessId, text: string, tokens?: number): RunResult {
	return { ok: true, harness, model: null, text, error: null, exitCode: 0, durationMs: 5, costUsd: 0, tokens };
}

/** Three members: a claude lead, b codex, c dsh — the default cast for orchestration tests. */
function trio() {
	return [
		member({ id: "a", harness: "claude", role: "实现者", lead: true }),
		member({ id: "b", harness: "codex", role: "审查者" }),
		member({ id: "c", harness: "dsh", role: "测试者" }),
	];
}

it("lets a Viewer read the room, not configure or run it", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi, "Room");
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		assert.equal(ref.configure, undefined);
		assert.equal(ref.start, undefined);
		assert.equal(ref.stop, undefined);
		await until(ref.status!, (s) => s === "idle", within("the status", ctx));
		await until(ref.members!, (ms) => ms.length === 0, within("the members", ctx));
		await until(ref.createdAt!, (at) => at > 0, within("the createdAt", ctx));
	});
});

it("lets an Editor (person) configure the room", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		assert.notEqual(ref.configure, undefined);
		await ref.configure!({ task: "ship it", cwd: "/tmp", members: [member({ id: "m1", harness: "codex" })] }, ctx);
		await until(ref.task!, (t) => t === "ship it", within("the task", ctx));
		await until(ref.cwd!, (c) => c === "/tmp", within("the cwd", ctx));
		await until(ref.members!, (ms) => ms.length === 1 && ms[0].harness === "codex", within("the members", ctx));
	});
});

it("lets a Participant configure and start/stop", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref) => {
		assert.notEqual(ref.configure, undefined);
		assert.notEqual(ref.start, undefined);
		assert.notEqual(ref.stop, undefined);
	});
});

it("replaces members whole and keeps omitted fields in configure", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "one", members: [member({ id: "a", harness: "claude" })] }, ctx);
		await ref.configure!({ members: [member({ id: "b", harness: "dsh" }), member({ id: "c", harness: "pi" })] }, ctx);
		await until(
			ref.members!,
			(ms) => ms.length === 2 && ms[0].id === "b" && ms[1].id === "c",
			within("members replaced", ctx),
		);
		assert.equal(ref.task!.value, "one", "task kept from the first configure");
	});
});

it("runs a single-member room directly, without orchestration", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!(
			{ task: "do it", cwd: "/work", members: [member({ id: "a", harness: "claude", role: "实现者" })] },
			ctx,
		);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length === 1, "the single member to run");
		assert.equal(fake.requests[0].harness, "claude");
		assert.match(fake.requests[0].prompt, /do it/);
		assert.doesNotMatch(fake.requests[0].prompt, /编排者/);
		fake.runs[0].resolve(okRun("claude", "single answer", 42));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		const settled = ref.members!.value;
		assert.equal(settled[0].status, "done");
		assert.equal(settled[0].output, "single answer");
		assert.equal(settled[0].tokens, 42);
		assert.deepEqual(
			ref.chat!.value.map((e) => e.kind),
			["user", "member"],
		);
	});
});

it("orchestrates: the lead plans, only assigned members run, prompts stay isolated", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "build the thing", cwd: "/work", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		assert.equal(fake.requests[0].harness, "claude");
		assert.match(fake.requests[0].prompt, /编排者/);
		fake.runs[0].resolve(
			okRun(
				"claude",
				'{"assignments":[{"member":"2","task":"审查登录接口"},{"member":"3","task":"补一条回归测试"}],"direct":false}',
				10,
			),
		);
		await waitFor(() => fake.requests.length === 3, "the two assigned workers to run");
		const b = fake.requests.find((r) => r.harness === "codex");
		const c = fake.requests.find((r) => r.harness === "dsh");
		assert.notEqual(b, undefined);
		assert.notEqual(c, undefined);
		assert.match(b!.prompt, /审查登录接口/);
		assert.match(b!.prompt, /审查者/);
		assert.doesNotMatch(b!.prompt, /补一条回归测试/);
		assert.doesNotMatch(b!.prompt, /测试者/);
		assert.match(c!.prompt, /补一条回归测试/);
		assert.match(c!.prompt, /测试者/);
		assert.doesNotMatch(c!.prompt, /审查登录接口/);
		assert.doesNotMatch(c!.prompt, /审查者/);
		// The lead has no worker run beyond its plan.
		assert.equal(fake.requests.filter((r) => r.harness === "claude").length, 1);

		fake.runs.find((r) => r.req.harness === "codex")!.resolve(okRun("codex", "审查完成", 20));
		fake.runs.find((r) => r.req.harness === "dsh")!.resolve(okRun("dsh", "测试完成", 30));
		await waitFor(() => fake.requests.length === 4, "the lead to review");
		const review = fake.requests[3];
		assert.equal(review.harness, "claude");
		assert.match(review.prompt, /审查完成/);
		assert.match(review.prompt, /测试完成/);
		fake.runs[3].resolve(okRun("claude", '{"action":"final","final":"最终：可以发布"}', 40));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));

		assert.deepEqual(
			ref.chat!.value.map((e) => e.kind),
			["user", "plan", "member", "member", "summary"],
		);
		assert.equal(ref.chat!.value.find((e) => e.kind === "summary")!.text, "最终：可以发布");
		const members = ref.members!.value;
		assert.equal(members.find((m) => m.id === "a")!.tokens, 50);
		assert.equal(members.find((m) => m.id === "b")!.tokens, 20);
		assert.equal(members.find((m) => m.id === "c")!.tokens, 30);
	});
});

it("passes full worker evidence and keeps the lead prompt prefix stable", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "build", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(
			okRun("claude", '{"assignments":[{"member":"2","task":"做甲"},{"member":"3","task":"做乙"}],"direct":false}'),
		);
		await waitFor(() => fake.requests.length === 3, "two workers to run, never the lead");
		assert.equal(fake.requests.filter((r) => r.harness === "claude").length, 1);
		const long = `${"甲".repeat(9000)}关键证据在此${"乙".repeat(9400)}`;
		fake.runs.find((r) => r.req.harness === "codex")!.resolve(okRun("codex", long));
		fake.runs.find((r) => r.req.harness === "dsh")!.resolve(okRun("dsh", "乙完成"));
		await waitFor(() => fake.requests.length === 4, "the lead to review");
		const review = fake.requests[3];
		assert.ok(review.prompt.includes(long));
		assert.doesNotMatch(review.prompt, /已截断/);
		// The lead's plan and review prompts share the same leading block (provider prompt cache).
		assert.ok(review.prompt.startsWith(fake.requests[0].prompt.split("\n\n请拆解")[0]));
		fake.runs[3].resolve(okRun("claude", '{"action":"final","final":"ok"}'));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
	});
});

it("asks one member, runs only that member, then finalizes", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "build", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(
			okRun(
				"claude",
				'{"assignments":[{"member":"2","task":"审查"},{"member":"3","task":"写测试"}],"direct":false}',
			),
		);
		await waitFor(() => fake.requests.length === 3, "the assigned workers to run");
		fake.runs.find((r) => r.req.harness === "codex")!.resolve(okRun("codex", "b的答案"));
		fake.runs.find((r) => r.req.harness === "dsh")!.resolve(okRun("dsh", "测试完成"));
		await waitFor(() => fake.requests.length === 4, "the lead to review");
		fake.runs[3].resolve(okRun("claude", '{"action":"ask","questions":[{"member":"3","question":"补个测试？"}]}'));
		await waitFor(() => fake.requests.length === 5, "the questioned member to run");
		assert.equal(fake.requests[4].harness, "dsh");
		assert.match(fake.requests[4].prompt, /补个测试？/);
		assert.equal(fake.requests.filter((r) => r.harness === "dsh").length, 2);
		fake.runs[4].resolve(okRun("dsh", "测试补了"));
		await waitFor(() => fake.requests.length === 6, "the lead to finalize");
		assert.match(fake.requests[5].prompt, /b的答案/);
		assert.match(fake.requests[5].prompt, /测试完成/);
		assert.match(fake.requests[5].prompt, /测试补了/);
		assert.deepEqual(
			fake.requests.map((r) => r.phase),
			["plan", undefined, undefined, "review", undefined, "final"],
		);
		fake.runs[5].resolve(okRun("claude", '{"action":"final","final":"最终汇总"}'));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		const kinds = ref.chat!.value.map((e) => e.kind);
		assert.equal(kinds[0], "user");
		assert.equal(kinds[1], "plan");
		assert.equal(kinds[kinds.length - 1], "summary");
		assert.equal(kinds.filter((x) => x === "member").length, 3);
		assert.equal(ref.chat!.value.find((e) => e.kind === "summary")!.text, "最终汇总");
	});
});

it("never asks more than one round", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "build", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(
			okRun(
				"claude",
				'{"assignments":[{"member":"2","task":"审查"},{"member":"3","task":"写测试"}],"direct":false}',
			),
		);
		await waitFor(() => fake.requests.length === 3, "the assigned workers to run");
		fake.runs.find((r) => r.req.harness === "codex")!.resolve(okRun("codex", "b的答案"));
		fake.runs.find((r) => r.req.harness === "dsh")!.resolve(okRun("dsh", "测试完成"));
		await waitFor(() => fake.requests.length === 4, "the lead to review");
		fake.runs[3].resolve(okRun("claude", '{"action":"ask","questions":[{"member":"3","question":"补个测试？"}]}'));
		await waitFor(() => fake.requests.length === 5, "the questioned member to run");
		fake.runs[4].resolve(okRun("dsh", "测试补了"));
		await waitFor(() => fake.requests.length === 6, "the lead to finalize");
		const again = '{"action":"ask","questions":[{"member":"2","question":"再来？"}]}';
		fake.runs[5].resolve(okRun("claude", again));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		assert.equal(fake.requests.length, 6, "no run beyond the single ask round");
		const text = ref.chat!.value.find((e) => e.kind === "summary")!.text;
		assert.match(text, /未核验/);
		assert.match(text, /b的答案/);
		assert.match(text, /测试补了/);
		assert.doesNotMatch(text, /action|再来/);
	});
});

it("parses a plan JSON wrapped in a code fence, and a single worker's answer is the summary", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!(
			{
				task: "build",
				members: [
					member({ id: "a", harness: "claude", role: "实现者", lead: true }),
					member({ id: "b", harness: "codex", role: "审查者" }),
				],
			},
			ctx,
		);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(
			okRun("claude", '```json\n{"assignments":[{"member":"2","task":"做X"}],"direct":false,"review":false}\n```'),
		);
		await waitFor(() => fake.requests.length === 2, "the assigned worker to run");
		assert.equal(fake.requests[1].harness, "codex");
		assert.match(fake.requests[1].prompt, /做X/);
		fake.runs[1].resolve(okRun("codex", "好了"));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		// One worker answered: no review call from the lead; its answer is the summary.
		assert.equal(fake.requests.length, 2);
		assert.deepEqual(
			ref.chat!.value.map((e) => e.kind),
			["user", "plan", "member", "summary"],
		);
		assert.equal(ref.chat!.value.find((e) => e.kind === "summary")!.text, "好了");
	});
});

it("corrects a malformed plan once with the original lead and never broadcasts an invalid plan", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		const members = trio();
		members[0].model = "chosen";
		members[0].write = true;
		await ref.configure!({ task: "build", members }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(okRun("claude", "这不是 JSON"));
		await waitFor(() => fake.requests.length >= 2, "one correction");
		assert.ok(fake.requests[1].prompt.startsWith(fake.requests[0].prompt));
		fake.runs[1].resolve(
			okRun("claude", '{"assignments":[{"member":2,"task":"有效"},{"member":"测试","task":"模糊匹配"}]}'),
		);
		await until(ref.status!, (s) => s === "done", within("room done", ctx));
		assert.equal(fake.requests.length, 2);
		for (const req of fake.requests) {
			assert.equal(req.harness, "claude");
			assert.equal(req.model, "chosen");
			assert.equal(req.phase, "plan");
			assert.equal(req.write, false);
		}
		assert.equal(ref.members!.value[0].status, "failed");
		assert.match(ref.chat!.value.at(-1)!.text, /编排失败/);
	});
});

it("allows direct answers for unrelated follow-ups even in rooms with high-risk tasks", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "协作审查生产部署", members: trio() }, ctx);
		await ref.followUp!({ message: "1+1?" }, ctx);
		await waitFor(() => fake.runs.length === 1, "plan");
		fake.runs[0].resolve(okRun("claude", '{"assignments":[],"direct":true,"answer":"2"}'));
		await until(ref.status!, (s) => s === "done", within("room done", ctx));
		assert.equal(fake.requests.length, 1);
		assert.equal(ref.chat!.value.at(-1)!.text, "2");
	});
});

it("never retries a failed planning call or executes its partial output", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "build", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.runs.length === 1, "plan");
		fake.runs[0].resolve({
			...okRun("claude", '{"assignments":[{"member":2,"task":"no"}]}'),
			ok: false,
			error: "timeout",
		});
		await until(ref.status!, (s) => s === "done", within("room done", ctx));
		assert.equal(fake.requests.length, 1);
		assert.match(ref.chat!.value.at(-1)!.text, /失败/);
	});
});

it("rejects direct collaboration shortcuts, merges tasks and asks by member, and preserves every distinct item", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "请协作审查", members: trio() }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.runs.length === 1, "plan");
		fake.runs[0].resolve(okRun("claude", '{"assignments":[],"direct":true,"answer":"不用协作"}'));
		await waitFor(() => fake.runs.length === 2, "correction");
		fake.runs[1].resolve(
			okRun(
				"claude",
				'{"assignments":[{"member":2,"task":"甲任务"},{"member":"b","task":"乙任务"}],"review":false}',
			),
		);
		await waitFor(() => fake.runs.length === 3, "worker");
		assert.match(fake.requests[2].prompt, /甲任务[\s\S]*乙任务/);
		fake.runs[2].resolve(okRun("codex", "独立意见"));
		await waitFor(() => fake.runs.length === 4, "review");
		fake.runs[3].resolve(
			okRun(
				"claude",
				'{"action":"ask","questions":[{"member":"审查者","question":"甲问题"},{"member":2,"question":"乙问题"},{"member":"b","question":"甲问题"}]}',
			),
		);
		await waitFor(() => fake.runs.length === 5, "ask");
		assert.match(fake.requests[4].prompt, /甲问题[\s\S]*乙问题/);
		assert.equal(fake.requests[4].prompt.split("甲问题").length, 2);
		fake.runs[4].resolve(okRun("codex", "补充"));
		await waitFor(() => fake.runs.length === 6, "final");
		fake.runs[5].resolve(okRun("claude", '{"action":"final","final":"结论"}'));
		await until(ref.status!, (s) => s === "done", within("room done", ctx));
		assert.deepEqual(
			fake.requests.map((r) => r.harness),
			["claude", "claude", "codex", "claude", "codex", "claude"],
		);
	});
});

for (const [task, write, review] of [
	["概括标题", false, undefined],
	["简短说明", true, false],
	["部署生产环境", false, false],
	["请分工协作", false, false],
] as const) {
	it(`keeps a single worker's review for ${task} and labels unverified work on review failure`, async () => {
		const ann = await k.person("Ann");
		const room = await k.thingIn(k.pi);
		await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, room, async (ref, ctx) => {
			const members = trio();
			members[1].write = write;
			await ref.configure!({ task, members }, ctx);
			await ref.start!(ctx);
			await waitFor(() => fake.runs.length === 1, "plan");
			fake.runs[0].resolve(
				okRun("claude", JSON.stringify({ assignments: [{ member: "2", task: "说明" }], review })),
			);
			await waitFor(() => fake.runs.length === 2, "worker");
			fake.runs[1].resolve(okRun("codex", "完成的部分"));
			await waitFor(() => fake.runs.length === 3, "review");
			assert.equal(fake.requests[2].phase, "review");
			fake.runs[2].resolve(
				write
					? { ...okRun("claude", '{"action":"final","final":"假结论"}'), ok: false, error: "failed" }
					: okRun("claude", '{"action":"final","final":"  "}'),
			);
			if (!write) {
				await waitFor(() => fake.runs.length === 4, "repair invalid review");
				assert.equal(fake.requests[3].write, false);
				fake.runs[3].resolve(okRun("claude", "invalid"));
			}
			await until(ref.status!, (s) => s === "done", within("room done", ctx));
			const text = ref.chat!.value.at(-1)!.text;
			assert.match(text, /未核验/);
			assert.match(text, /完成的部分/);
			assert.doesNotMatch(text, /action|假结论/);
		});
	});
}

it("follows up with one member directly, running only that member", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!(
			{
				task: "build",
				members: [
					member({ id: "a", harness: "claude", lead: true }),
					member({ id: "b", harness: "codex", role: "审查者" }),
				],
			},
			ctx,
		);
		await ref.followUp!({ message: "再看一遍", memberId: "b" }, ctx);
		await waitFor(() => fake.requests.length === 1, "only the direct target to run");
		assert.equal(fake.requests[0].harness, "codex");
		assert.match(fake.requests[0].prompt, /再看一遍/);
		fake.runs[0].resolve(okRun("codex", "看完了", 7));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		assert.deepEqual(
			ref.chat!.value.map((e) => e.kind),
			["user", "member"],
		);
		assert.equal(ref.chat!.value.find((e) => e.kind === "user")!.memberId, "b");
		assert.equal(ref.members!.value.find((m) => m.id === "b")!.tokens, 7);
	});
});

it("orchestrates a follow-up to all through the lead with the previous summary", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!(
			{
				task: "build",
				members: [
					member({ id: "a", harness: "claude", role: "实现者", lead: true }),
					member({ id: "b", harness: "codex", role: "审查者" }),
				],
			},
			ctx,
		);
		// First run: plan → one worker → its answer is the summary (no review call).
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		fake.runs[0].resolve(
			okRun("claude", '{"assignments":[{"member":"2","task":"简述X"}],"direct":false,"review":false}', 3),
		);
		await waitFor(() => fake.requests.length === 2, "the worker to run");
		fake.runs[1].resolve(okRun("codex", "b的答案", 4));
		await until(ref.status!, (s) => s === "done", within("the first run done", ctx));

		await ref.followUp!({ message: "再优化一下" }, ctx);
		await waitFor(() => fake.requests.length === 3, "the lead to plan the follow-up");
		assert.equal(fake.requests[2].harness, "claude");
		assert.match(fake.requests[2].prompt, /再优化一下/);
		assert.match(fake.requests[2].prompt, /b的答案/);
		fake.runs[2].resolve(
			okRun("claude", '{"assignments":[{"member":"2","task":"优化X"}],"direct":false,"review":false}', 6),
		);
		await waitFor(() => fake.requests.length === 4, "the worker to run again");
		assert.match(fake.requests[3].prompt, /优化X/);
		fake.runs[3].resolve(okRun("codex", "优化好了", 8));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		assert.equal(ref.chat!.value.filter((e) => e.kind === "user").length, 2);
		assert.equal(ref.chat!.value[ref.chat!.value.length - 1].text, "优化好了");
		assert.equal(ref.members!.value.find((m) => m.id === "b")!.tokens, 12);
		assert.equal(ref.members!.value.find((m) => m.id === "a")!.tokens, 9);
	});
});

it("accumulates tokens on a member across runs", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "do", members: [member({ id: "a", harness: "claude" })] }, ctx);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length === 1, "the member to run");
		fake.runs[0].resolve(okRun("claude", "one", 5));
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		assert.equal(ref.members!.value[0].tokens, 5);

		await ref.followUp!({ message: "again", memberId: "a" }, ctx);
		await waitFor(() => fake.requests.length === 2, "the member to run again");
		fake.runs[1].resolve(okRun("claude", "two", 7));
		await until(ref.status!, (s) => s === "done", within("the room done again", ctx));
		assert.equal(ref.members!.value[0].tokens, 12);
	});
});

it("stop during orchestration stops handles and marks members stopped", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!(
			{
				task: "long",
				members: [member({ id: "a", harness: "claude", lead: true }), member({ id: "b", harness: "codex" })],
			},
			ctx,
		);
		await ref.start!(ctx);
		await waitFor(() => fake.requests.length >= 1, "the lead to plan");
		await ref.stop!(ctx);
		await until(ref.status!, (s) => s === "done", within("the room done", ctx));
		assert.equal(fake.runs[0].handle.stopped, true);
		const members = ref.members!.value;
		assert.equal(members.find((m) => m.id === "a")!.status, "stopped");
		assert.equal(members.find((m) => m.id === "b")!.status, "stopped");
	});
});

it("refuses a second start while running", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "long", members: [member({ id: "a", harness: "claude" })] }, ctx);
		await ref.start!(ctx);
		await until(ref.members!, (ms) => ms[0]?.status === "running", within("running", ctx));
		await assert.rejects(ref.start!(ctx), (error) => isChordError(error, "invalid"));
	});
});

it("refuses to start a room with no runnable members", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await assert.rejects(ref.start!(ctx), (error) => isChordError(error, "invalid"));
	});
});

it("truncates a member's output", async () => {
	const ann = await k.person("Ann");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "big", members: [member({ id: "a", harness: "claude" })] }, ctx);
		await ref.start!(ctx);
		await until(ref.members!, (ms) => ms[0]?.status === "running", within("running", ctx));
		fake.runs[0].resolve(okRun("claude", "x".repeat(25_000)));
		await until(ref.members!, (ms) => ms[0]?.status === "done", within("done", ctx));
		const output = ref.members!.value[0].output;
		assert.ok(output.startsWith("x"), "keeps the head of the output");
		assert.ok(output.length < 20_100, "truncates around 20k characters");
	});
});
