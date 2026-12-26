import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, isChordError, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

// Exercise the real protocol boundary (including retries, accounting and worker prompts), not a second parser.
let k: KindServer<typeof RoomKind>;
let person: Awaited<ReturnType<typeof k.person>>;
before(async () => {
	k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	person = await k.person("QA");
});
after(() => k.close());

function member(id: string, role: string, patch: Partial<RoomMember> = {}): RoomMember {
	return {
		id,
		role,
		model: id,
		harness: "pi",
		lead: false,
		write: true,
		instruction: "",
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		tokens: 0,
		costUsd: 0,
		...patch,
	};
}
// Only runnable members count; the lead is #2, and may not be assigned, even under an alias.
const roster = [
	member("skip", "空卡", { harness: "" }),
	member("dev", " 开发 "),
	member("lead", "主持", { lead: true }),
	member("qa", "测试员"),
	member("ops", "运维"),
];
const job = { member: "开发", task: "甲职责" };
const query = { member: "qa", question: "乙问题" };
const plan = (...assignments: unknown[]) => JSON.stringify({ assignments });
const ask = (...questions: unknown[]) => JSON.stringify({ action: "ask", questions });
const answer = JSON.stringify({ action: "final", final: "结论" });

async function room() {
	const id = await k.thingIn(k.pi);
	await k.role(k.pi, id, { kind: "person", person: person.person }, "participant");
	return id;
}

async function run(plans: string[], reviews = [answer], members = roster, task = "说明", finals = [answer]) {
	const requests: RunRequest[] = [];
	setRunner((req) => {
		requests.push(req);
		const replies = req.phase === "plan" ? plans : req.phase === "review" ? reviews : finals;
		const text = req.phase ? (replies.length > 1 ? replies.shift()! : replies[0]) : `${req.model}答复`;
		return {
			done: Promise.resolve({
				ok: true,
				harness: req.harness,
				text,
				model: req.model ?? null,
				error: null,
				exitCode: 0,
				durationMs: 1,
				tokens: 9,
			}),
			stop() {},
		};
	});
	return k.holding(person, k.pi, await room(), async (ref, ctx) => {
		await ref.configure!({ members, task }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("dispatch", ctx));
		const chat = ref.chat!.value;
		return {
			requests,
			route: requests.map((r) => r.phase ?? r.model),
			chat,
			calls: chat[0].calls!,
			summary: chat.at(-1)!,
		};
	});
}

it("rejects ambiguous or empty identities atomically and never turns a bad DM into a public request", async () => {
	const requests: RunRequest[] = [];
	setRunner((req) => {
		requests.push(req);
		throw new Error("unexpected dispatch");
	});
	await k.holding(person, k.pi, await room(), async (ref, ctx) => {
		await ref.configure!({ members: roster, task: "before" }, ctx);
		for (const bad of ["", "  ", "\u200B", " dev ", "dev", "lead", "skip"]) {
			await assert.rejects(
				ref.configure!({ members: [...roster, member(bad, "新成员")], task: "after" }, ctx),
				(e) => isChordError(e, "invalid"),
				JSON.stringify(bad),
			);
		}
		await assert.rejects(
			ref.configure!({ members: [...roster, member("other", "副主持", { lead: true })] }, ctx),
			(e) => isChordError(e, "invalid"),
		);
		for (const memberId of [" ", "unknown", "skip", "开发", "1", "lead "]) {
			await assert.rejects(ref.followUp!({ memberId, message: "私聊" }, ctx), (e) => isChordError(e, "invalid"));
		}
		assert.equal(ref.task!.value, "before");
		assert.deepEqual(
			ref.members!.value.map((m) => m.id),
			roster.map((m) => m.id),
		);
		assert.equal(ref.chat!.value.length, 0);
		assert.equal(requests.length, 0);
	});
});

const valid = plan(job);
const oneAsk = ask(query);
const fence = (s: string) => ["前缀", "```json", s, "```", "后缀"].join("\n");
const envelopes = [
	(s: string) => `[${s}]`,
	(s: string) => `[null,${s},false]`,
	(s: string) => `${s}\n${answer}`,
	(s: string) => `\uFEFF${fence(s)}\n改为：{`,
	(s: string) => s.replace(/"member":"[^"]+"/, '"member":1.00000000000000001'),
	(s: string) => s.replace(/"member":"[^"]+"/, '"member":2.99999999999999999'),
	(s: string) => s.replace('"member":', '"me\\u006dber":"ops","member":'),
	(s: string) => s.replace('"member":', '"member":"主持","member":'),
	(s: string) => s.slice(0, -1),
	(s: string) => JSON.stringify({ nested: JSON.parse(s) }),
];

for (const malformed of [
	...envelopes.map((wrap) => wrap(valid)),
	...[
		{ action: "blocked", reason: "未授权" },
		{ answer: "不委派" },
		{ direct: "false" },
		{ review: "false" },
		{ review: null },
	].map((flags) => JSON.stringify({ assignments: [job], ...flags })),
	`{"assignments":[],"assignments":[${JSON.stringify(job)}]}`,
	`{"direct":true,"direct":false,"assignments":[${JSON.stringify(job)}]}`,
	plan({ ...job, question: "不应派工" }),
	plan({ ...job, memberId: "ops" }),
	JSON.stringify({ direct: true, assignments: [job], answer: "直接" }),
	JSON.stringify({ direct: true, assignments: [], answer: "直接", review: true }),
	JSON.stringify({ direct: true, assignments: [], answer: "\u200B" }),
]) {
	it(`refuses a malformed plan without partial dispatch: ${JSON.stringify(malformed)}`, async () => {
		const r = await run([malformed]);
		assert.deepEqual(r.route, ["plan", "plan"]);
		assert.equal(r.summary.unverified, true);
		assert.deepEqual(
			r.chat.map((e) => e.kind),
			["user", "summary"],
		);
	});
}

it("charges invalid protocol calls but labels them failed, including a failed correction", async () => {
	const r = await run(["坏计划", plan(job, { member: "测试", task: "不执行" })]);
	assert.deepEqual(r.route, ["plan", "plan"]);
	assert.deepEqual(
		r.calls.map((c) => [c.memberId, c.tokens, c.ok]),
		[
			["lead", 9, false],
			["lead", 9, false],
		],
	);
	assert.match(r.calls[0].diagnostic!, /坏计划/);
	assert.match(r.calls[1].diagnostic!, /不执行/);
	assert.ok(r.requests.every((req) => !req.write && req.model === "lead"));
});

it("only the corrected targets run; neither a bad plan nor a bad ask spills into a later stage", async () => {
	const r = await run(
		[plan(job, { member: 2, task: "不要派给自己" }), plan({ member: "3", task: "纠正职责" })],
		[ask(query, { member: "lead", question: "主持" }), ask({ member: "运维", question: "纠正问题" })],
	);
	assert.deepEqual(r.route, ["plan", "plan", "qa", "review", "review", "ops", "final"]);
	assert.deepEqual(
		r.calls.map((c) => c.ok),
		[false, true, true, false, true, true, true],
	);
	assert.equal(r.requests[4].write, false);
	assert.doesNotMatch(r.requests[2].prompt, /甲职责|乙问题/);
	assert.doesNotMatch(r.requests[5].prompt, /甲职责|乙问题/);
	assert.equal(r.summary.text, "结论");
});

for (const bad of [
	...envelopes.map((wrap) => wrap(oneAsk)),
	...[{ final: "不追问" }, { assignments: [job] }, { reason: "阻塞" }].map((flags) =>
		JSON.stringify({ action: "ask", questions: [query], ...flags }),
	),
	`{"action":"blocked","action":"ask","questions":[${JSON.stringify(query)}]}`,
	ask({ ...query, task: "混合动作" }),
	JSON.stringify({ action: "final", final: "假结论", questions: [query] }),
]) {
	it(`never asks or claims success on a conflicting review: ${JSON.stringify(bad)}`, async () => {
		const r = await run([valid], [bad]);
		assert.deepEqual(r.route, ["plan", "dev", "review", "review"]);
		assert.deepEqual(
			r.calls.map((c) => c.ok),
			[true, true, false, false],
		);
		assert.equal(r.summary.unverified, true);
	});
}

for (const [label, extra, token] of [
	["numeric role", member("other", " 1 "), "1"],
	["numeric id", member("1", "数据"), "1"],
	["role/id collision", member("other", "dev"), "dev"],
	["trimmed role", member("other", " 开发\t"), "开发"],
	["lead alias", member("other", "lead"), "lead"],
] as const) {
	it(`fails closed on ${label} in both phases`, async () => {
		const cast = [...roster, extra];
		const assign = await run(
			[plan({ member: "ops", task: "有效" }, { member: token, task: "歧义" })],
			[answer],
			cast,
		);
		assert.deepEqual(assign.route, ["plan", "plan"]);
		const review = await run(
			[plan({ member: 3, task: "有效" })],
			[ask({ member: token, question: "歧义" }, query)],
			cast,
		);
		assert.deepEqual(review.route, ["plan", "qa", "review", "review"]);
	});
}

it("never confuses an unnamed member's displayed fallback with a real role", async () => {
	const r = await run(
		[plan({ member: "成员", task: "歧义" })],
		[answer],
		[...roster, member("a", ""), member("b", "成员")],
	);
	assert.deepEqual(r.route, ["plan", "plan"]);
});

it("does not count an unnamed lead as a member displayed under the fallback label", async () => {
	const cast = [member("lead", ""), member("worker", "成员")];
	const r = await run([plan({ member: "成员", task: "有效" })], [answer], cast);
	assert.deepEqual(r.route, ["plan", "worker", "review"]);
});

const badFields: unknown[] = [null, false, true, 0, 1.25, -1, {}, [], [1], "", " \n", "\u200B", "\u2060"];
const badNames = [
	...badFields,
	2,
	"lead",
	"主持",
	"skip",
	"空卡",
	"1.0",
	"1e0",
	"01",
	"#1",
	"测试",
	"测试员甲",
	"@dev",
	5,
	Number.MAX_SAFE_INTEGER + 1,
];
for (const phase of ["plan", "review"] as const) {
	const field = phase === "plan" ? "task" : "question";
	const good = phase === "plan" ? job : query;
	const badItems = [
		null,
		false,
		[],
		"ops",
		{},
		...badNames.map((member) => ({ member, [field]: "不应执行" })),
		...badFields.map((value) => ({ member: "ops", [field]: value })),
	];
	it(`${phase}: rejects ${badItems.length} malformed mixed lists at alternating positions`, async () => {
		for (const [i, bad] of badItems.entries()) {
			const items = i % 2 ? [good, bad] : [bad, good];
			const r = phase === "plan" ? await run([plan(...items)]) : await run([valid], [ask(...items)]);
			assert.deepEqual(
				r.route,
				phase === "plan" ? ["plan", "plan"] : ["plan", "dev", "review", "review"],
				JSON.stringify(items),
			);
			assert.equal(r.summary.unverified, true);
		}
	});
}

it("handles fenced JSON, braces, escapes and many aliases without losing tasks or broadcasting", async () => {
	const aliases = [1, " 1 ", " 开发", "dev", 3, "3", "测试员", " qa "];
	const targets = new Map<string, string[]>([
		["dev", []],
		["qa", []],
	]);
	// Seeded strings include escaped quotes, code fences, odd/even backslash runs and fake JSON keys.
	let seed = 0xadecaf;
	const fragments = ['"', '"member":', '"task":', "🙂", "\\", "\\\\", "```", "\t", "{}", "[]", "：", "开发"];
	const items = Array.from({ length: 256 }, (_, i) => {
		const index = (i * 13) % aliases.length;
		const data = Array.from({ length: 12 }, () => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			return fragments[seed % fragments.length];
		}).join("");
		const task = `标记${i}🙂:${data}结束`;
		targets.get(index < 4 ? "dev" : "qa")!.push(task);
		return { member: aliases[index], task };
	});
	const final = '答复带代码：\n```json\n{"action":"ask"}\n```\n\\';
	const r = await run(
		[fence(plan(...items, ...items.toReversed()))],
		[fence(ask(query, { member: 3, question: "乙问题" }, { member: "测试员", question: "丙问题" }))],
		roster,
		"说明",
		[fence(JSON.stringify({ action: "final", final }))],
	);
	assert.deepEqual(r.route, ["plan", "dev", "qa", "review", "qa", "final"]);
	for (const req of r.requests.slice(1, 3)) {
		const expected = targets.get(req.model!)!;
		assert.deepEqual(req.prompt.split("你的任务：\n")[1].split("\n\n")[0].split("\n"), expected);
	}
	assert.match(r.requests[4].prompt, /追问：\n乙问题\n丙问题\n/);
	assert.equal(r.summary.text, final);
});

it("accepts an ordinal shared with its own role/id, and unambiguous numbers for duplicate roles", async () => {
	const cast = [member("1", "1"), roster[0], roster[2], member("east", "评审"), member("west", " 评审 ")];
	const r = await run(
		[plan({ member: 1, task: "A" }, { member: "1", task: "B" }, { member: 4, task: "D" })],
		[ask({ member: "3", question: "C" })],
		cast,
	);
	assert.deepEqual(r.route, ["plan", "1", "west", "review", "east", "final"]);
	assert.deepEqual(
		r.chat
			.filter((e) => e.kind === "member")
			.map((e) => e.assignment)
			.sort(),
		["A\nB", "C", "D"],
	);
});

it("does not reinterpret a valid direct answer or a blocker containing nested dispatch instructions", async () => {
	const direct = JSON.stringify({ assignments: [], direct: true, answer: oneAsk, review: false });
	const r = await run([fence(direct)]);
	assert.deepEqual(r.route, ["plan"]);
	assert.equal(r.summary.text, oneAsk);
	const blocked = JSON.stringify({ action: "blocked", reason: oneAsk });
	const stopped = await run([valid], [blocked]);
	assert.deepEqual(stopped.route, ["plan", "dev", "review"]);
	assert.equal(stopped.summary.unverified, true);
});
