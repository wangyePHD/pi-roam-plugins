import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type ChatEntry, RoomKind, type RoomMember, RoomStateSchema } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

const members = ["dev", "lead", "qa"].map(
	(id): RoomMember => ({
		id,
		harness: "pi",
		model: id,
		role: id,
		instruction: "",
		write: id === "dev",
		lead: id === "lead",
		status: "queued",
		output: "",
		error: "",
		tokens: 0,
		durationMs: 0,
		costUsd: 0,
	}),
);
const original = "请协作验证任务-42";
const plan = (dev = "验证初始目标-A", qa = "") =>
	JSON.stringify({ assignments: [{ member: 1, task: dev }, ...(qa ? [{ member: "qa", task: qa }] : [])] });
const ask = (question: string) => JSON.stringify({ action: "ask", questions: [{ member: "dev", question }] });
const final = JSON.stringify({ action: "final", final: "最终通过" });
const interrupted = new Error("transport lost");
const blocked = "[BLOCKED] 请指定准确项目";
const firstReport = "首次交付 src/item.ts:55";
const button = "继续核验上一轮未完成的任务";

// Seed synthetic historical chat via the same value contract; only the isolated kindServer owns this value.
const initial = { task: original, members, cwd: "/old", chat: [], mode: "parallel", status: "done", createdAt: 1 };
const fixture = agentRoomPlugin.thingValue(RoomKind, "state", { version: 6, schema: RoomStateSchema, empty: initial });

async function room(t: TestContext, script: Record<string, (string | Error)[]>, history?: ChatEntry[]) {
	const requests: RunRequest[] = [];
	setRunner((req) => {
		requests.push(req);
		const result = script[req.model ?? ""]?.shift() ?? new Error("unexpected call");
		return {
			done: Promise.resolve({
				ok: typeof result === "string",
				text: typeof result === "string" ? result : null,
				harness: req.harness,
				model: req.model ?? null,
				error: result instanceof Error ? result.message : null,
				exitCode: result instanceof Error ? 1 : 0,
				durationMs: 1,
				tokens: 7,
			}),
			stop() {},
		};
	});
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	const person = await k.person("QA");
	const id = await k.thingIn(k.pi);
	await k.role(k.pi, id, { kind: "person", person: person.person }, "participant");
	if (history)
		await k.host.root((ctx) => fixture.start(id, { ...initial, chat: history }, ctx), context, { principal: person });
	const holders = await k.holders([person], k.pi, id);
	t.after(async () => {
		await holders.release();
		await k.close();
	});
	const [{ ref, ctx }] = holders.held;
	const configure = (opts: { cwd?: string; members?: RoomMember[]; task?: string }) => ref.configure!(opts, ctx);
	if (!history) await configure({ task: original, members, cwd: "/old" });
	const turn = async (message?: string, memberId?: string) => {
		const from = requests.length;
		if (message === undefined) await ref.start!(ctx);
		else await ref.followUp!({ message, memberId }, ctx);
		await until(ref.status!, (s) => s === "done", within(message ?? "start", ctx));
		const calls = requests.slice(from);
		const user = ref.chat!.value.findLast((e) => e.kind === "user")!;
		assert.equal(user.calls?.length ?? 0, calls.length, "only charge the current turn");
		return { calls, phases: calls.map((c) => c.phase ?? c.model), last: ref.chat!.value.at(-1)!, user };
	};
	return { turn, configure };
}

for (const [name, failures] of [
	["transport", [interrupted]],
	["invalid plan", ["bad", "bad"]],
] as const) {
	it(`replans after ${name} failure despite intervening private work, preserving corrections`, async (t) => {
		const { turn } = await room(t, { lead: [...failures, plan(), final], dev: ["PRIVATE answer", firstReport] });
		const root = await turn("公开验证唯一项目-X", "lead");
		assert.equal(root.last.unverified, true);
		await turn("PRIVATE question", "dev");
		assert.deepEqual((await turn("你为什么没有核验？")).phases, []);
		const retry = await turn("继续，目标改为 project-Y");
		assert.equal(retry.user.resumeFrom, root.user.id);
		assert.deepEqual(retry.phases, ["plan", "dev", "review"]);
		for (const { prompt } of retry.calls) {
			assert.match(prompt, /唯一项目-X/);
			assert.match(prompt, /project-Y/);
			assert.doesNotMatch(prompt, /PRIVATE/);
		}
		assert.equal(retry.last.text, "最终通过");
	});
}

it("retains every clarification across multiple failed plans and subsequent review-only recovery", async (t) => {
	const { turn } = await room(t, { lead: [interrupted, interrupted, plan(), interrupted, final], dev: [firstReport] });
	const root = await turn();
	const one = await turn("继续：仅项目A");
	assert.deepEqual(one.phases, ["plan"]);
	assert.match(one.calls[0].prompt, /仅项目A/);
	const two = await turn("继续核验，排除功能B");
	assert.deepEqual(two.phases, ["plan", "dev", "review"]);
	const three = await turn(button);
	assert.deepEqual(three.phases, ["review"]);
	for (const retry of [two, three]) {
		assert.equal(retry.user.resumeFrom, root.user.id);
		for (const call of retry.calls) assert.match(call.prompt, /任务-42[\s\S]*仅项目A[\s\S]*排除功能B/);
	}
});

it("keeps the original assignment, incremental questions and raw evidence through failed final and review", async (t) => {
	const { turn } = await room(t, {
		lead: [plan(), ask("核对反例-B"), interrupted, ask("追加证据-C"), interrupted, final],
		dev: [firstReport, "增量答复1", "增量答复2"],
	});
	const root = await turn();
	const one = await turn("继续，补充输出行号");
	assert.deepEqual(one.phases, ["review", "dev", "final"]);
	const two = await turn(button);
	assert.deepEqual(two.phases, ["review"]);
	assert.equal(two.user.resumeFrom, root.user.id);
	for (const part of [
		original,
		"初始目标-A",
		firstReport,
		"反例-B",
		"增量答复1",
		"输出行号",
		"追加证据-C",
		"增量答复2",
	])
		assert.ok(two.calls[0].prompt.includes(part), part);
});

for (const failure of [interrupted, "  ", blocked]) {
	it(`retries only an incomplete increment (${String(failure).trim() || "empty"}), keeping earlier evidence and its directory`, async (t) => {
		const { turn, configure } = await room(t, {
			lead: [plan(), ask("只读检查 /old/src"), interrupted, final],
			dev: [firstReport, failure, "补证交付-D"],
		});
		const root = await turn();
		assert.equal(root.last.unverified, true);
		if (failure === blocked) assert.deepEqual((await turn(button)).phases, []);
		await configure({ cwd: "/new" });
		const retry = await turn(button);
		assert.deepEqual(retry.phases, ["dev", "review"]);
		const [worker, review] = retry.calls;
		assert.equal(worker.write, false);
		assert.match(worker.prompt, /只读检查 \/new\/src/);
		assert.ok(worker.prompt.includes(firstReport));
		const last = await turn(button);
		assert.deepEqual(last.phases, ["review"]);
		for (const call of [worker, review, last.calls[0]]) assert.match(call.prompt, /旧目录 \/old/);
		for (const call of [review, last.calls[0]])
			for (const item of [firstReport, "初始目标-A", "补证交付-D"]) assert.ok(call.prompt.includes(item), item);
	});
}

it("reuses only the completed workers and keeps the corrected worker's assignment over repeated failures", async (t) => {
	const { turn } = await room(t, {
		lead: [plan("只读检查", "查账"), final, final, final],
		dev: [firstReport],
		qa: [interrupted, interrupted, "账目完成"],
	});
	const root = await turn();
	assert.equal(root.last.unverified, true);
	const one = await turn("继续，账本在表格C");
	assert.equal(one.last.unverified, true);
	const two = await turn("continue");
	for (const retry of [one, two]) {
		assert.deepEqual(retry.phases, retry === one ? ["qa"] : ["qa", "review"]);
		assert.equal(retry.user.resumeFrom, root.user.id);
		assert.match(retry.calls[0].prompt, /表格C/);
		assert.match(retry.calls[0].prompt, /查账/);
		if (retry === two) assert.ok(retry.calls[1].prompt.includes(firstReport));
		else assert.ok(one.last.text.includes(firstReport));
	}
	assert.equal(two.last.text, "最终通过");
});

for (const command of ["好，继续", "那，继续核验。", "请，接着吧", "为什么核验失败？", "为何审阅未通过"]) {
	it(`does not treat '${command}' as new information authorizing blocked work`, async (t) => {
		const { turn } = await room(t, { lead: [plan()], dev: [blocked] });
		const root = await turn();
		const reply = await turn(command);
		assert.deepEqual(reply.phases, []);
		assert.equal(reply.user.resumeFrom, root.user.id);
		assert.equal(reply.last.unverified, true);
	});
}

for (const phase of ["review", "final"]) {
	it(`waits for clarification when the lead explicitly blocked ${phase}`, async (t) => {
		const stop = JSON.stringify({ action: "blocked", reason: "请说明审批编号" });
		const { turn } = await room(t, {
			lead: [plan(), ...(phase === "final" ? [ask("追查编号")] : []), stop, final],
			dev: [firstReport, "仍需审批"],
		});
		const root = await turn();
		assert.equal(root.last.unverified, true);
		for (const command of [button, "你为什么没核验", "继续"]) assert.deepEqual((await turn(command)).phases, []);
		const resolved = await turn("继续核验，已授权编号027");
		assert.deepEqual(resolved.phases, ["review"]);
		assert.match(resolved.calls[0].prompt, /编号027/);
		assert.ok(resolved.calls[0].prompt.includes(firstReport));
	});
}

it("a room directory change is not a correction for a member using an override", async (t) => {
	const { turn, configure } = await room(t, { lead: [plan(), final], dev: [blocked, firstReport] });
	const override = (cwd: string) => members.map((m) => (m.id === "dev" ? { ...m, cwd } : m));
	await configure({ members: override("/member") });
	await turn();
	await configure({ cwd: "/new" });
	assert.deepEqual((await turn("继续")).phases, []);
	await configure({ members: override("") });
	const retry = await turn("继续");
	assert.deepEqual(retry.phases, ["dev", "review"]);
	assert.equal(retry.calls[0].cwd, "/new");
});

it("recognizes an explicit empty cwd as distinct from an unknown historical cwd", async (t) => {
	const { turn, configure } = await room(t, { lead: [plan(), final], dev: [blocked, firstReport] });
	await configure({ cwd: "" });
	await turn();
	await configure({ cwd: "/target" });
	assert.deepEqual((await turn(button)).phases, ["dev", "review"]);
});

it("rewrites only the original project root, not path substrings or similarly named siblings", async (t) => {
	const { turn, configure } = await room(t, {
		lead: [plan("只读检查 /old/src 和 /old，排除 /old-copy 与 /else/old"), final],
		dev: [blocked, firstReport],
	});
	await turn();
	await configure({ cwd: "/new$1" });
	const retry = await turn(button);
	assert.match(retry.calls[0].prompt, /\/new\$1\/src 和 \/new\$1，排除 \/old-copy 与 \/else\/old/);
});

for (const [change, altered] of Object.entries({
	"write granted": members.map((m) => ({ ...m, write: true })),
	"write revoked": members.map((m) => ({ ...m, write: false })),
	"lead switched": members.map((m) => ({ ...m, lead: m.id === "qa" })),
	"role changed": members.map((m) => ({ ...m, role: `new-${m.role}` })),
	"model changed": members.map((m) => ({ ...m, model: "other" })),
	"instruction changed": members.map((m) => ({ ...m, instruction: "extra" })),
	"harness disabled": members.map((m) => (m.id === "qa" ? { ...m, harness: "" } : m)),
	"only one left": [members[0]],
	reordered: [...members].reverse(),
})) {
	it(`refuses to resume with ${change}, but allows restoring the original roster`, async (t) => {
		const { turn, configure } = await room(t, { lead: [plan(), interrupted, final], dev: [firstReport] });
		const root = await turn();
		await configure({ members: altered });
		const rejected = await turn(button);
		assert.deepEqual(rejected.phases, []);
		assert.equal(rejected.last.unverified, true);
		await configure({ members });
		const retry = await turn(button);
		assert.equal(retry.user.resumeFrom, root.user.id);
		assert.deepEqual(retry.phases, ["review"]);
	});
}

it("does not replan after a silent write permission change even before a plan exists", async (t) => {
	const { turn, configure } = await room(t, { lead: [interrupted, plan(), final], dev: [firstReport] });
	await turn();
	await configure({ members: members.map((m) => ({ ...m, write: true })) });
	assert.deepEqual((await turn(button)).phases, []);
	await configure({ members });
	assert.deepEqual((await turn(button)).phases, ["plan", "dev", "review"]);
});

it("a new public request supersedes a pending task; subsequent continue cannot resurrect the failed task", async (t) => {
	const direct = JSON.stringify({ assignments: [], direct: true, answer: "2" });
	const { turn } = await room(t, { lead: [plan(), direct, plan("新任务"), final], dev: [blocked, "新的报告"] });
	await turn();
	const next = await turn("1+1?");
	assert.equal(next.user.resumeFrom, undefined);
	assert.equal(next.last.text, "2");
	const retry = await turn(button);
	assert.equal(retry.user.resumeFrom, undefined);
	assert.deepEqual(retry.phases, ["plan", "dev", "review"]);
	assert.doesNotMatch(retry.calls.at(-1)!.prompt, /请指定准确项目/);
});

function legacy(report: string, assignment = plan("历史只读检查")): ChatEntry[] {
	return [
		{ kind: "user", memberId: "", id: "root", text: original, at: 1 },
		{ kind: "plan", memberId: "lead", id: "p", text: assignment, at: 2 },
		{ kind: "member", memberId: "dev", id: "m", text: report, at: 3 },
		{ kind: "summary", memberId: "lead", id: "s", text: "历史未核验", unverified: true, at: 4 },
	];
}

it("recovers a legacy report by plan and member without optional snapshots", async (t) => {
	const { turn } = await room(t, { lead: [final] }, legacy(firstReport));
	const retry = await turn(button);
	assert.equal(retry.user.resumeFrom, "root");
	assert.deepEqual(retry.phases, ["review"]);
	assert.match(retry.calls[0].prompt, /历史只读检查/);
	assert.ok(retry.calls[0].prompt.includes(firstReport));
});

it("requires explicit clarification for a legacy blocker without cwd metadata", async (t) => {
	const { turn, configure } = await room(t, { lead: [final], dev: [firstReport] }, legacy(blocked));
	await configure({ cwd: "/new" });
	assert.deepEqual((await turn(button)).phases, []);
	const retry = await turn("继续，目标是插件Z");
	assert.deepEqual(retry.phases, ["dev", "review"]);
	assert.equal(retry.calls[0].write, false);
});

it("keeps the legacy inference for a substituted checkout with an explicit old path", async (t) => {
	const { turn, configure } = await room(
		t,
		{ lead: [final], dev: [firstReport] },
		legacy("`/old` 内不存在该项目，转而分析其他实现"),
	);
	assert.deepEqual((await turn(button)).phases, []);
	await configure({ cwd: "/new" });
	assert.deepEqual((await turn(button)).phases, ["dev", "review"]);
});

for (const [reason, history] of Object.entries({
	"unknown assignment": legacy(firstReport, plan("目标").replace('"member":1', '"member":"missing"')),
	"plan missing its only report": legacy(firstReport).filter((e) => e.kind !== "member"),
	"plan missing one of two reports": legacy(firstReport, plan("dev work", "qa work")),
	"all evidence lost but work was charged": legacy(firstReport)
		.filter((e) => e.kind !== "member" && e.kind !== "plan")
		.map((e) =>
			e.kind === "user"
				? {
						...e,
						calls: [
							{
								memberId: "dev",
								harness: "pi",
								model: "dev",
								phase: "work",
								ok: true,
								tokens: 1,
								estimated: false,
							},
						],
					}
				: e,
		),
})) {
	it(`never silently accepts or automatically replays incomplete history: ${reason}`, async (t) => {
		const { turn } = await room(t, { lead: [final] }, history);
		const attempt = await turn(button);
		assert.deepEqual(attempt.phases, []);
		assert.equal(attempt.last.unverified, true);
	});
}

it("keeps explanations scoped to the pending public failure even with an old private summary", async (t) => {
	const history = legacy(firstReport);
	history.push(
		{ kind: "user", memberId: "qa", id: "private", text: "PRIVATE question", at: 5 },
		{ kind: "summary", memberId: "qa", id: "private-summary", text: "PRIVATE secret", at: 6, unverified: true },
	);
	const { turn } = await room(t, { lead: [final] }, history);
	const why = await turn("为什么没有核验？");
	assert.deepEqual(why.phases, []);
	assert.doesNotMatch(why.last.text, /PRIVATE/);
	assert.match(why.last.text, /历史未核验/);
	const retry = await turn(button);
	assert.deepEqual(retry.phases, ["review"]);
	assert.doesNotMatch(retry.calls[0].prompt, /PRIVATE/);
});

for (const [summary, canRetry] of [
	["主持审阅失败，以下成员结果未核验。", false],
	["编排失败：未派发任务。", true],
] as const) {
	it(`legacy history without ledger or reports: ${summary}`, async (t) => {
		const history = legacy(firstReport).filter((e) => e.kind === "user" || e.kind === "summary");
		history[1].text = summary;
		const { turn } = await room(t, { lead: [plan(), final], dev: [firstReport] }, history);
		const retry = await turn(button);
		assert.deepEqual(retry.phases, canRetry ? ["plan", "dev", "review"] : []);
		assert.equal(!!retry.last.unverified, !canRetry);
	});
}

it("a trailing directory separator does not prevent retargeting files or double their separator", async (t) => {
	const { turn, configure } = await room(t, {
		lead: [plan("只读检查 /old/src/util.ts"), final],
		dev: [blocked, firstReport],
	});
	await configure({ cwd: "/old/" });
	await turn();
	await configure({ cwd: "/new/" });
	const retry = await turn(button);
	assert.match(retry.calls[0].prompt, /\/new\/src\/util.ts/);
});

it("only asks the lead again after its own directory is corrected, and clears the blocker after a transport failure", async (t) => {
	const stop = JSON.stringify({ action: "blocked", reason: "工作区有误" });
	const { turn, configure } = await room(t, { lead: [plan(), stop, interrupted, final], dev: [firstReport] });
	await turn();
	await configure({ cwd: "/new" });
	const retry = await turn(button);
	assert.deepEqual(retry.phases, ["review"]);
	assert.match(retry.calls[0].prompt, /旧目录 \/old/);
	assert.deepEqual((await turn(button)).phases, ["review"]);
});

it("an explicitly addressed private continue cannot resume pending public work", async (t) => {
	const { turn } = await room(t, { lead: [plan(), interrupted, final], dev: [firstReport, "PRIVATE answer"] });
	await turn();
	const direct = await turn("继续，PRIVATE", "dev");
	assert.equal(direct.user.resumeFrom, undefined);
	assert.deepEqual(direct.phases, ["dev"]);
	const retry = await turn(button);
	assert.deepEqual(retry.phases, ["review"]);
	assert.doesNotMatch(retry.calls[0].prompt, /PRIVATE/);
});

it("a separator-only cwd edit does not authorize replaying a blocked assignment", async (t) => {
	const { turn, configure } = await room(t, { lead: [plan()], dev: [blocked] });
	await turn();
	await configure({ cwd: "/old/" });
	assert.deepEqual((await turn(button)).phases, []);
});

it("does not confuse stored numeric member IDs in an ask with planner roster positions", async (t) => {
	const { turn, configure } = await room(t, {
		lead: [plan(), ask("追查"), interrupted, final],
		dev: [firstReport, "补证通过"],
	});
	await configure({ members: members.map((m) => (m.id === "dev" ? { ...m, id: "3" } : m)) });
	const root = await turn();
	assert.deepEqual(root.phases, ["plan", "dev", "review", "dev", "final"]);
	const retry = await turn(button);
	assert.deepEqual(retry.phases, ["review"]);
	assert.match(retry.calls[0].prompt, /补证通过/);
});
