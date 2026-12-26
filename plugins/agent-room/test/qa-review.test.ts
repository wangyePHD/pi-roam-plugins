import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type ChatEntry, RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import { unresolved } from "../review-status.ts";
import type { RunRequest, RunResult } from "../runner.ts";
import server, { setRunner } from "../server.ts";

let k: KindServer<typeof RoomKind>;
before(async () => {
	k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
});
after(() => k.close());

const members = ["lead", "dev", "qa"].map(
	(id): RoomMember => ({
		id,
		role: id,
		model: id,
		harness: "pi",
		instruction: "",
		lead: id === "lead",
		write: id !== "qa",
		status: "queued",
		output: "",
		error: "",
		tokens: 0,
		costUsd: 0,
		durationMs: 0,
	}),
);
const plan = JSON.stringify({ assignments: [{ member: 2, task: "修复边界条件并报告结果" }] });
const report = "已修改 src/parse.ts:17，运行单测 20/20 通过";
const more = "空值测试见 test/parser.ts:22";
const final = (answer: string) => JSON.stringify({ action: "final", final: answer });
const success = final("证据已核对，单测 20/20 通过");
const blocked = (reason: string) => JSON.stringify({ action: "blocked", reason });
const ask = (question: string, member = "dev") => JSON.stringify({ action: "ask", questions: [{ member, question }] });
const question = ask("空值测试在哪一行？");
type Reply = string | Partial<RunResult>;
const failure = (error: string, exitCode = 0, text: string | null = null): Reply => ({
	ok: false,
	error,
	exitCode,
	text,
});

// One fresh room per case; every invocation (including unexpected attempts) stays inside the fake runner.
async function replay(answers: Reply[], task = "协作修复边界条件", initial: Reply = report, resume = false) {
	const requests: RunRequest[] = [];
	const script = [plan, initial, ...answers];
	setRunner((req) => {
		const reply = script[requests.length] ?? failure("unexpected extra call");
		requests.push(req);
		const result: RunResult = {
			harness: req.harness,
			model: req.model ?? null,
			ok: true,
			text: null,
			error: null,
			exitCode: 0,
			durationMs: 1,
			tokens: 7,
			...(typeof reply === "string" ? { text: reply } : reply),
		};
		return { done: Promise.resolve(result), stop() {} };
	});
	const person = await k.person("Reviewer");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: person.person }, "participant");
	let chat: ChatEntry[] = [];
	await k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task, members, cwd: "/mock" }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("review settled", ctx));
		if (resume) {
			assert.equal(ref.chat!.value.at(-1)?.unverified, true);
			await ref.followUp!({ message: "继续核验上一轮未完成的任务" }, ctx);
			await until(ref.status!, (s) => s === "done", within("review resumed", ctx));
		}
		chat = ref.chat!.value;
	});
	const summary = chat.at(-1)!;
	assert.equal(summary.kind, "summary");
	const calls = chat.flatMap((e) => e.calls ?? []);
	assert.equal(calls.length, requests.length);
	assert.equal(
		calls.reduce((s, c) => s + c.tokens, 0),
		requests.length * 7,
	);
	const phases = requests.slice(2).map((r) => r.phase ?? r.model);
	return { summary, calls, requests, phases };
}

function onlyRepair(req: RunRequest) {
	assert.equal(req.repair, true);
	assert.equal(req.write, false);
	assert.doesNotMatch(req.prompt, /权限：可写|在本阶段完成并验证/);
	assert.ok(req.prompt.includes(report));
}

for (const phase of ["review", "final"] as const) {
	const start = phase === "review" ? [] : [question, more];
	const prefix = phase === "review" ? [] : ["review", "dev"];
	for (const [name, empty] of [
		["null", { text: null }],
		["whitespace", " \n\t"],
		["no final text", failure("no final answer text")],
		["tool-only Pi answer", failure("pi ended with a tool call and no final answer")],
		["Pi toolUse", failure("pi stopReason: toolUse")],
		["blank final field", final("\n  ")],
		["invisible final field", final("\u200b\u2060")],
		["placeholder", final("（没有输出）")],
		["invalid JSON", '{"action":"final","final":"broken'],
	] as const) {
		it(`${phase}: repairs ${name} once without redispatch or replaying writes`, async () => {
			const { phases, calls, requests, summary } = await replay([...start, empty, success]);
			assert.deepEqual(phases, [...prefix, phase, phase]);
			assert.equal(calls.at(-2)?.ok, false);
			assert.ok(calls.at(-2)?.diagnostic);
			assert.equal(calls.at(-1)?.ok, true);
			onlyRepair(requests.at(-1)!);
			if (phase === "final") assert.ok(requests.at(-1)!.prompt.includes(more));
			assert.ok(!summary.unverified);
			assert.match(summary.text, /20\/20/);
		});
	}
	for (const [name, error] of [
		["timeout", failure("timed out after 600s")],
		["aborted", failure("pi stopReason: aborted")],
		["auth failure", failure("unauthorized: no final answer text")],
		["nonzero exit", failure("no final answer text", 1)],
		["partial output", failure("empty final", 0, success)],
	] as const) {
		it(`${phase}: never retries or accepts ${name}`, async () => {
			const { phases, summary } = await replay([...start, error, success]);
			assert.deepEqual(phases, [...prefix, phase]);
			assert.equal(summary.unverified, true);
			assert.doesNotMatch(summary.text, /证据已核对/);
		});
	}
	it(`${phase}: a second empty answer fails closed and stops`, async () => {
		const { phases, calls, summary } = await replay([...start, "", failure("no final answer text"), success]);
		assert.deepEqual(phases, [...prefix, phase, phase]);
		assert.ok(calls.slice(-2).every((c) => !c.ok));
		assert.equal(summary.unverified, true);
	});
	it(`${phase}: preserves a genuine request for authorization without trying to correct it away`, async () => {
		const reason = "生产系统需要用户补充授权和目标路径";
		const { phases, summary } = await replay([...start, blocked(reason), success]);
		assert.deepEqual(phases, [...prefix, phase]);
		assert.equal(summary.unverified, true);
		assert.ok(summary.text.includes(reason));
	});
	it(`${phase}: explicit missing critical evidence must survive failed correction`, async () => {
		const gap = "核心证据不足，无法完成核验：缺少基准值";
		const { phases, summary, requests } = await replay([...start, final(gap), final(gap), success]);
		assert.deepEqual(phases, [...prefix, phase, phase]);
		assert.equal(summary.unverified, true);
		onlyRepair(requests.at(-1)!);
		assert.ok(requests.at(-1)!.prompt.includes(gap));
		assert.match(summary.text, /缺少基准值/);
	});
	it(`${phase}: missing internal reports already in the prompt need a read-only recheck, not user input`, async () => {
		const { phases, summary, requests, calls } = await replay([
			...start,
			blocked("请用户重新提供本轮成员的完整报告"),
			success,
		]);
		assert.deepEqual(phases, [...prefix, phase, phase]);
		onlyRepair(requests.at(-1)!);
		assert.match(calls.at(-2)!.diagnostic!, /成员的完整报告/);
		assert.ok(!summary.unverified);
	});
}

it("a single supplement and synthesis cannot authorize another write by either actor", async () => {
	const { requests, summary, phases } = await replay([question, more, success]);
	assert.deepEqual(phases, ["review", "dev", "final"]);
	assert.deepEqual(
		requests.map((r) => r.write),
		[false, true, true, false, false],
	);
	for (const req of requests.slice(3)) assert.doesNotMatch(req.prompt, /权限：可写/);
	assert.ok(requests[4].prompt.includes(more));
	assert.ok(!summary.unverified);
});

it("permission changes must not rewrite quoted material from the user or the worker", async () => {
	const quote = "用户授权且要求的写入尚未落实时，在本阶段完成并验证。";
	const evidence = `已确认报告包含原句：${quote}`;
	const { requests, phases } = await replay(["malformed", question, more, success], undefined, evidence);
	assert.deepEqual(phases, ["review", "review", "dev", "final"]);
	for (const req of requests.slice(3)) {
		assert.equal(req.write, false);
		assert.ok(req.prompt.includes(evidence));
		assert.equal(req.prompt.split(quote).length, 2);
	}
});

it("a corrected ask can still target a real evidence gap", async () => {
	const { phases, requests, summary } = await replay([final("本次核心核验尚未完成"), question, more, success]);
	assert.deepEqual(phases, ["review", "review", "dev", "final"]);
	onlyRepair(requests[3]);
	assert.equal(requests[4].write, false);
	assert.ok(requests[5].prompt.includes(more));
	assert.ok(!summary.unverified);
});

it("never dispatches again for a second ask even with a final field", async () => {
	const again = JSON.stringify({ ...JSON.parse(question), final: "不要交付" });
	const { summary, phases, calls } = await replay([question, more, again, success]);
	assert.deepEqual(phases, ["review", "dev", "final"]);
	assert.equal(summary.unverified, true);
	assert.doesNotMatch(summary.text, /不要交付/);
	assert.equal(calls.at(-1)?.ok, false);
});

for (const [name, output] of [
	["mixed control messages", `${success}\n${blocked("authorization")}`],
	["array of decisions", `[${success}]`],
	["contradictory unverified flag", JSON.stringify({ action: "final", final: "错误结论", unverified: true })],
	[
		"final with pending questions",
		JSON.stringify({ action: "final", final: "错误结论", questions: [{ member: 2, question: "重做" }] }),
	],
	["invalid recipient", ask("补充", "lead")],
	["unknown recipient", ask("补充", "unknown")],
	["request to repeat an attached report", ask("请重新发送你之前的完整报告")],
	["request for a user click", blocked("请用户点击「继续核验」后再审阅")],
] as const) {
	it(`review: corrects ${name} without contacting workers`, async () => {
		const { summary, phases, requests } = await replay([output, success]);
		assert.deepEqual(phases, ["review", "review"]);
		onlyRepair(requests.at(-1)!);
		assert.ok(!summary.unverified);
		assert.match(summary.text, /证据已核对/);
	});
}

it("parses a fenced summary containing nested braces, quotes, code fences and examples", async () => {
	const text = '已核对：\n```js\nconst msg = { state: "未核验" };\n```';
	const { summary, phases } = await replay([["```json", final(text), "```"].join("\n")]);
	assert.deepEqual(phases, ["review"]);
	assert.equal(summary.text, text);
});

it("rechecks available history on resume without another write grant or another request to the user", async () => {
	const missing = blocked("请提供上一轮未核验汇总原文才能继续核验");
	const { requests, phases, summary } = await replay(["", "", missing, success], undefined, report, true);
	assert.deepEqual(phases, ["review", "review", "review", "review"]);
	assert.ok(requests.slice(3).every((req) => !req.write));
	assert.match(requests[4].prompt, /历史未核验记录/);
	onlyRepair(requests[5]);
	assert.ok(!summary.unverified);
});

for (const reason of ["证据不足，缺少第三方签发的报告", "缺少成员报告和上线授权", "请提供上一轮未核验汇总原文"]) {
	it(`cannot assume missing evidence exists: ${reason}`, async () => {
		const { summary, phases } = await replay([blocked(reason), success]);
		assert.deepEqual(phases, ["review"]);
		assert.equal(summary.unverified, true);
		assert.ok(summary.text.includes(reason));
	});
}

it("does not mistake product usage guidance for a request to a human", async () => {
	const text = "使用方法：请点击「继续核验」以复用原始报告。";
	const { summary, phases } = await replay([final(text)], "如何操作协作室？");
	assert.deepEqual(phases, ["review"]);
	assert.equal(summary.text, text);
});

it("a BLOCKED marker cannot be smuggled through the lead's final field", async () => {
	const { summary, phases } = await replay([final("[BLOCKED] 需要用户确认路径"), success]);
	assert.deepEqual(phases, ["review"]);
	assert.equal(summary.unverified, true);
	assert.match(summary.text, /确认路径/);
});

it("product feedback cannot depend on a checkout even when expressed as a blocker", async () => {
	const error = blocked("请先切换工作目录，以便进行本地源码审计");
	const { summary, requests, phases } = await replay([error, success], "反思产品体验有什么不足");
	assert.deepEqual(phases, ["review", "review"]);
	onlyRepair(requests[3]);
	assert.ok(!summary.unverified);
});

for (const [name, reply] of [
	["runtime failure", failure("timeout", 1, "partial proof")],
	["empty answer", " "],
	["first-line blocker", "[BLOCKED] 请授权"],
	["blocker under a handoff", "进展摘要：权限不足\n[BLOCKED] 请授权"],
] as const) {
	it(`no synthesis after ${name} during supplementation`, async () => {
		const { phases, summary } = await replay([question, reply, success]);
		assert.deepEqual(phases, ["review", "dev"]);
		assert.equal(summary.unverified, true);
	});
}

it("one unrelated answer cannot replace a failed worker's original assignment", async () => {
	const { summary, requests } = await replay([question, more, success], undefined, failure("timeout", 1));
	assert.equal(summary.unverified, true);
	assert.ok(!requests.slice(2).some((r) => r.write));
});

it("oversized evidence exceeding the segment budget stops without asking the writer to regenerate it", async () => {
	const { requests, summary, phases } = await replay(Array(9).fill("片段记录"), undefined, "a".repeat(22000 * 8 + 1));
	assert.deepEqual(phases, [], "known impossible budget: stop before spending any calls");
	assert.ok(requests.slice(2).every((req) => req.repair && !req.write));
	assert.equal(summary.unverified, true);
});

for (const text of [
	"本轮历史未核验记录仍未解除。",
	"不能宣布全部核验完成。",
	"本次尚未通过验收。",
	"关键结论仍未核实，缺测试记录。",
	"**核心核验尚未完成**，请勿发布。",
	"验收结论：未通过。",
	"本轮未核验。",
	"本轮仅有初步结果，仍未通过验收。",
	"本次阶段结论：仍有未核验项。",
	"核验结论：未核验。",
	"证据不足。",
	"证据不足，无法完成核验。",
	"核心证据仍然不足，不能确认交付。",
	"Core verification is still incomplete.",
]) {
	it(`detects an explicit outstanding review: ${text}`, () => assert.equal(unresolved(text), true));
}
for (const text of [
	"本轮已通过验收。",
	"历史未核验状态已解除，关键部分已核实。",
	"本轮已完成核验，可选兼容性测试未验证。",
	"验收通过。错误口令验证未通过，符合预期。",
	"注意：可选依赖的验证尚未完成。",
	"历史问题：上轮验收未通过，本轮验收已通过。",
	"证据不足以支持性能提升，结论是不建议发布。",
	"本次核实了上轮未通过验收的问题，已修复并通过。",
	"如何处理未核验汇总：点击继续核验。",
	"回归用例：`不能宣布全部核验完成` 应标记为未核验。",
	"Core verification passed; optional e2e tests not run.",
]) {
	it(`does not veto a valid or limited conclusion: ${text}`, () => assert.equal(unresolved(text), false));
}
