import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

// Deliberately put the explicit lead second, so routing to the first runnable member would fail.
const members = ["dev", "lead", "qa"].map(
	(id): RoomMember => ({
		id,
		harness: "pi",
		model: id,
		role: id,
		lead: id === "lead",
		instruction: "",
		write: id === "dev",
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		tokens: 0,
		costUsd: 0,
	}),
);
const plan = JSON.stringify({
	direct: false,
	review: true,
	assignments: [
		{ member: "1", task: "修复解析器" },
		{ member: "3", task: "复测空输入" },
	],
});
const dev = "已修改 src/parser.ts:43";
const qa = "反例 tests/empty.ts:17 仍超时";
const final = JSON.stringify({ action: "final", final: "空输入已修复并验证" });

// Per-member queues keep the script independent of the order in which parallel workers run.
async function scriptedRoom(t: TestContext, replies: Record<string, string[]>) {
	const requests: RunRequest[] = [];
	setRunner((req) => {
		requests.push(req);
		return {
			done: Promise.resolve({
				ok: true,
				text: replies[req.model ?? ""]?.shift() ?? "",
				harness: req.harness,
				model: req.model ?? null,
				error: null,
				exitCode: 0,
				durationMs: 1,
			}),
			stop() {},
		};
	});
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	t.after(() => k.close());
	const person = await k.person("Ops");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: person.person }, "participant");
	return { k, person, room, requests };
}

function calls(requests: RunRequest[]) {
	return requests.map((r) => `${r.model}:${r.phase ?? "work"}`);
}

it("corrects review once, then resumes public lead review across a private exchange without redispatch", async (t) => {
	const question = "如何解释超时反例？";
	const ask = JSON.stringify({ action: "ask", questions: [{ member: "1", question }] });
	const delta = "已修正边界条件，复测通过";
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, "格式错误", "仍不是 JSON", ask, final],
		dev: [dev, delta],
		qa: [qa, "私聊答复：内部记录"],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "解析器维护", cwd: "/work", members }, ctx);
		await ref.followUp!({ memberId: "lead", message: "请分工修复并验证空输入" }, ctx);
		await until(ref.status!, (s) => s === "done", within("failed review", ctx));
		assert.equal(ref.chat!.value[0].memberId, "");
		assert.deepEqual(calls(requests.slice(0, 1)), ["lead:plan"]);
		assert.deepEqual(calls(requests.slice(1, 3)).sort(), ["dev:work", "qa:work"]);
		assert.deepEqual(calls(requests.slice(3)), ["lead:review", "lead:review"]);
		assert.notEqual(requests[4].prompt, requests[3].prompt, "correct the format, not a blind retry");
		const failed = ref.chat!.value.at(-1)!;
		assert.equal(failed.kind, "summary");
		assert.equal(failed.unverified, true);

		await ref.followUp!({ memberId: "qa", message: "私聊问题：内部编号？" }, ctx);
		await until(ref.status!, (s) => s === "done", within("private reply", ctx));
		assert.deepEqual(calls(requests.slice(5)), ["qa:work"]);
		assert.match(requests[5].prompt, /私聊问题/);
		assert.deepEqual(
			ref.chat!.value.slice(-2).map((e) => [e.kind, e.memberId]),
			[
				["user", "qa"],
				["member", "qa"],
			],
		);
		assert.equal(ref.chat!.value.at(-1)!.text, "私聊答复：内部记录");

		await ref.followUp!({ memberId: "lead", message: "那你去做啊" }, ctx);
		await until(ref.status!, (s) => s === "done", within("resumed review", ctx));
		const resumed = requests.slice(6);
		assert.deepEqual(calls(resumed), ["lead:review", "dev:work", "lead:final"]);
		for (const req of resumed) assert.doesNotMatch(req.prompt, /私聊问题|私聊答复/);
		const [review, followUp, synthesis] = resumed;
		for (const evidence of [dev, qa]) assert.ok(review.prompt.includes(evidence), evidence);
		assert.ok(followUp.prompt.includes(question));
		assert.ok(followUp.prompt.includes(qa), "the other worker's public evidence reaches the questioned worker");
		for (const evidence of [dev, qa, delta]) assert.ok(synthesis.prompt.includes(evidence), evidence);
		const summary = ref.chat!.value.at(-1)!;
		assert.equal(summary.kind, "summary");
		assert.equal(summary.text, "空输入已修复并验证");
		assert.ok(!summary.unverified);
	});
});

it("keeps a first-line blocker unresolved until the directory changes, then retries only the blocked worker", async (t) => {
	const blocked = "[BLOCKED] 找不到目标项目，请确认目录\n尚未运行测试。";
	const passed = "tests/empty.ts:17 复测通过";
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, final, final], // Even a well-formed success cannot override the blocker.
		dev: [dev],
		qa: [blocked, passed],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "协作修复并验证空输入", cwd: "/wrong", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("blocked work", ctx));
		assert.deepEqual(calls(requests.filter((r) => !r.phase)).sort(), ["dev:work", "qa:work"]);
		const blockedSummary = ref.chat!.value.at(-1)!;
		assert.equal(blockedSummary.kind, "summary");
		assert.equal(blockedSummary.unverified, true);
		assert.match(blockedSummary.text, /找不到目标项目/);
		const count = requests.length;

		await ref.followUp!({ memberId: "lead", message: "继续" }, ctx);
		await until(ref.status!, (s) => s === "done", within("still blocked", ctx));
		assert.equal(requests.length, count, "no model calls while the directory is unchanged");
		const reminder = ref.chat!.value.at(-1)!;
		assert.equal(reminder.kind, "summary");
		assert.equal(reminder.unverified, true);
		assert.match(reminder.text, /目录/);

		await ref.configure!({ cwd: "/target" }, ctx);
		await ref.followUp!({ memberId: "lead", message: "继续" }, ctx);
		await until(ref.status!, (s) => s === "done", within("retried work", ctx));
		const retried = requests.slice(count);
		assert.deepEqual(calls(retried), ["qa:work", "lead:review"]);
		assert.equal(retried[0].cwd, "/target");
		assert.match(retried[0].prompt, /复测空输入/);
		for (const evidence of [dev, passed]) assert.ok(retried[1].prompt.includes(evidence), evidence);
		const summary = ref.chat!.value.at(-1)!;
		assert.equal(summary.kind, "summary");
		assert.equal(summary.text, "空输入已修复并验证");
		assert.ok(!summary.unverified);
	});
});

it("stops a substituted project, explains the failure, and rechecks only the correct target", async (t) => {
	const report = '**`/wrong` 内不存在名为"协作室"的实现**。因此本次审计对象是**最接近的候选实现：DeepScientist**';
	const assignments = [
		{ member: "1", task: "从 /wrong 只读定位现有协作室源码，全程只读" },
		{ member: "3", task: "调研外部标杆" },
	];
	const conclusion = "项目已核对\n```ts\nconst x = {};\n```";
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [JSON.stringify({ assignments }), JSON.stringify({ action: "final", final: conclusion })],
		dev: [report, "目标插件 /correct/plugin.json 已核实"],
		qa: ["外部调研结论"],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "调研并审计协作室实现", cwd: "/wrong", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("wrong project", ctx));
		assert.equal(requests.length, 3);
		assert.equal(requests[1].write, false);
		assert.equal(ref.chat!.value.at(-1)?.unverified, true);
		await ref.followUp!({ memberId: "lead", message: "你为什么没有核验呢" }, ctx);
		await until(ref.status!, (s) => s === "done", within("reason", ctx));
		assert.match(ref.chat!.value.at(-1)!.text, /阻塞/);
		assert.equal(requests.length, 3);
		await ref.configure!({ cwd: "/correct" }, ctx);
		await ref.followUp!({ message: "继续核验上一轮未完成的任务" }, ctx);
		await until(ref.status!, (s) => s === "done", within("corrected", ctx));
		assert.deepEqual(calls(requests.slice(3)), ["dev:work", "lead:review"]);
		assert.doesNotMatch(requests[3].prompt, /\/wrong/);
		assert.equal(requests[3].write, false);
		assert.match(requests[4].prompt, /外部调研结论/);
		assert.doesNotMatch(requests[4].prompt, /DeepScientist/);
		assert.equal(ref.chat!.value.at(-1)?.text, conclusion);
	});
});

it("retains failed review diagnostics and accepts a single format-only repair", async (t) => {
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, "无效回复", final],
		dev: [dev],
		qa: [qa],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "审阅", cwd: "/work", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("repair", ctx));
		const ledger = ref.chat!.value[0].calls!;
		assert.equal(ledger[3].ok, false);
		assert.match(ledger[3].diagnostic!, /无效回复/);
		assert.equal(ledger[4].ok, true);
		assert.equal(requests[4].repair, true);
		assert.equal(requests[4].write, false);
		assert.equal(ref.chat!.value.at(-1)!.text, "空输入已修复并验证");
	});
});

it("answers product feedback from evidence without requiring a checkout in the selected folder", async (t) => {
	const badPlan = JSON.stringify({
		assignments: [
			{ member: "1", task: "负责现有产品的独立实现审计，从 /arbitrary 只读定位实际项目" },
			{ member: "3", task: "仅负责外部标杆调研" },
		],
	});
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [badPlan, final],
		dev: ["体验建议"],
		qa: ["外部调研"],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "反思我们的功能有什么不足，有什么值得借鉴？", cwd: "/arbitrary", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("feedback", ctx));
		assert.ok(requests.every((r) => r.cwd === "/arbitrary"));
		assert.doesNotMatch(requests[1].prompt, /只读定位实际项目|pi-agent-room/);
		assert.match(requests[1].prompt, /不查找或读取本地文件/);
		assert.equal(requests[1].write, false);
		assert.match(requests[3].prompt, /外部调研/);
	});
});

it("keeps complete evidence for review, follow-up and synthesis and automatically corrects out-of-scope questions", async (t) => {
	const reports = [`${"甲".repeat(9150)}证据甲${"乙".repeat(9282)}`, `${"丙".repeat(1500)}证据乙${"丁".repeat(2209)}`];
	const ask = (question: string) => JSON.stringify({ action: "ask", questions: [{ member: "1", question }] });
	const delta = `${"增".repeat(2200)}补充证据${"量".repeat(2400)}`;
	const research = JSON.stringify({
		assignments: [
			{ member: "1", task: "标杆调研" },
			{ member: "3", task: "评估体验" },
		],
	});
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [research, ask("请做本地源码审计"), ask("请补充交叉验证，不进行本地源码审计"), final],
		dev: [reports[0], delta],
		qa: [reports[1]],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "反思产品体验有什么不足", cwd: "/work", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("automatic correction", ctx));
		assert.deepEqual(calls(requests), [
			"lead:plan",
			"dev:work",
			"qa:work",
			"lead:review",
			"lead:review",
			"dev:work",
			"lead:final",
		]);
		for (const i of [3, 4, 6]) for (const report of reports) assert.ok(requests[i].prompt.includes(report));
		assert.equal(requests[4].repair, true);
		assert.equal(requests[4].write, false);
		assert.ok(requests[5].prompt.includes(reports[0]));
		assert.ok(requests[6].prompt.includes(delta));
		assert.equal(ref.chat!.value.filter((e) => e.kind === "user").length, 1);
		assert.equal(ref.chat!.value.at(-1)?.text, "空输入已修复并验证");
	});
});

it("reviews every part of oversized evidence without rerunning workers", async (t) => {
	const big = `${"甲".repeat(21999)}🐳${"中".repeat(22000)}尾部证据${"终".repeat(8000)}`;
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, "首段", "中段", "末段", final],
		dev: [big],
		qa: [qa],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "验证报告", cwd: "/work", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("parts", ctx));
		assert.equal(requests.length, 7);
		const chunks = requests.slice(3, 6);
		assert.ok(chunks.every((r) => !r.write && r.repair));
		assert.equal(chunks.map((r) => r.prompt.split("\n").at(-1)).join(""), big);
		for (const part of ["首段", "中段", "末段", qa]) assert.ok(requests[6].prompt.includes(part));
		assert.equal(ref.chat!.value.at(-1)?.text, "空输入已修复并验证");
	});
});

it("does not accept an answer that explicitly says the critical review remains outstanding", async (t) => {
	const unresolved = JSON.stringify({
		action: "final",
		final: "上一轮历史未核验汇总仍未解除，不能宣布全部核验完成。",
	});
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, unresolved, unresolved],
		dev: [dev],
		qa: [qa],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "核验", cwd: "/work", members }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("incomplete", ctx));
		assert.equal(requests.length, 5);
		assert.equal(requests[4].repair, true);
		assert.equal(ref.chat!.value.at(-1)?.unverified, true);
	});
});

it("a pronoun in a comparison is not a command to repeat the original team assignment", async (t) => {
	const direct = JSON.stringify({
		assignments: [],
		direct: true,
		review: false,
		answer: "优势是并行局部编辑，有待实测。",
	});
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, final, direct, direct, plan, final],
		dev: [dev, dev],
		qa: [qa, qa],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "首次必须分别调研，交叉审阅", members, cwd: "/work" }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("first", ctx));
		const n = requests.length;
		await ref.followUp!(
			{ memberId: "lead", message: "那它有没有潜力呢？它相比于 AR 来说，做 code to video，它最大的潜力是什么？" },
			ctx,
		);
		await until(ref.status!, (s) => s === "done", within("direct", ctx));
		assert.deepEqual(calls(requests.slice(n)), ["lead:plan"]);
		assert.match(ref.chat!.value.at(-1)!.text, /并行局部编辑/);
		await ref.followUp!({ memberId: "lead", message: "让大家分别核验它的优势" }, ctx);
		await until(ref.status!, (s) => s === "done", within("explicit team", ctx));
		assert.deepEqual(calls(requests.slice(n + 1)).sort(), [
			"dev:work",
			"lead:plan",
			"lead:plan",
			"lead:review",
			"qa:work",
		]);
	});
});

it("repairs a verbatim pass-through before dispatching a follow-up", async (t) => {
	const q = "比较两种方案的速度差异";
	const copy = JSON.stringify({ assignments: [{ member: 1, task: q }] });
	const { k, person, room, requests } = await scriptedRoom(t, {
		lead: [plan, final, copy, plan, final],
		dev: [dev, dev],
		qa: [qa, qa],
	});
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: "分别调研", members, cwd: "/work" }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("initial", ctx));
		const n = requests.length;
		await ref.followUp!({ message: q }, ctx);
		await until(ref.status!, (s) => s === "done", within("fixed", ctx));
		assert.deepEqual(calls(requests.slice(n, n + 2)), ["lead:plan", "lead:plan"]);
		assert.equal(requests.length, n + 5);
		assert.ok(requests[n + 2].prompt.includes("你的任务：\n修复解析器"));
	});
});
