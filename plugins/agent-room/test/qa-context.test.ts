import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, isChordError, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

function member(id: string, role: string, lead = false): RoomMember {
	return {
		id,
		role,
		lead,
		harness: "pi",
		model: `model-${id}`,
		instruction: "",
		write: false,
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		costUsd: 0,
		tokens: 0,
	};
}
const dev = member("dev", "前端");
const qa = member("dev-qa", "质控");
const lead = member("lead", "主持", true);
const team = [dev, lead, qa];
const plan = (...ids: string[]) =>
	JSON.stringify({ assignments: ids.map((id) => ({ member: id, task: `给${id}的任务` })) });
const final = (text: string) => JSON.stringify({ action: "final", final: text });
const direct = (text: string) => JSON.stringify({ assignments: [], direct: true, answer: text });

type Room = {
	configure(members: RoomMember[], task?: string): Promise<void>;
	send(message: string, replies: Record<string, string[]>, memberId?: string): Promise<RunRequest[]>;
};

// Exercise the real room methods, turn boundaries and recorded chat. A queue per model makes parallel work deterministic.
async function room(members: RoomMember[], run: (room: Room) => Promise<void>) {
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	try {
		const person = await k.person("Context QA");
		const thing = await k.thingIn(k.pi);
		await k.role(k.pi, thing, { kind: "person", person: person.person }, "participant");
		await k.holding(person, k.pi, thing, async (ref, ctx) => {
			async function configure(members: RoomMember[], task?: string) {
				await ref.configure!({ members, task }, ctx);
			}
			await configure(members, "共同目标");
			await run({
				configure,
				async send(message, replies, memberId) {
					const requests: RunRequest[] = [];
					const expected = Object.entries(replies)
						.flatMap(([key, values]) => values.map(() => key))
						.sort();
					setRunner((req) => {
						requests.push(req);
						const text = replies[req.model?.slice(6) ?? ""]?.shift() ?? "";
						return {
							done: Promise.resolve({
								ok: true,
								text,
								harness: req.harness,
								model: req.model ?? null,
								error: null,
								exitCode: 0,
								durationMs: 1,
							}),
							stop() {},
						};
					});
					await ref.followUp!({ message, memberId }, ctx);
					await until(ref.status!, (s) => s === "done", within("finished turn", ctx));
					assert.deepEqual(requests.map((req) => req.model?.slice(6)).sort(), expected);
					const turn = ref.chat!.value.findLast((e) => e.kind === "user")!;
					assert.ok(turn.text === message);
					assert.equal(turn.calls?.length, requests.length);
					return requests;
				},
			});
		});
	} finally {
		await k.close();
	}
}

it("a single member's public follow-up must not replay even its own private reply", () =>
	room([dev], async ({ send }) => {
		await send("公开问题", { dev: ["公开依据"] });
		await send("密问", { dev: ["密答"] }, dev.id);
		const [next] = await send("继续", { dev: ["好"] }, "");
		assert.doesNotMatch(next.prompt, /密问|密答/);
		assert.match(next.prompt, /公开依据/);
	}));

it("removing the other members cannot promote a private answer to the public conversation", () =>
	room(team, async ({ send, configure }) => {
		await send("个人资料", { dev: ["仅供内部：暗号"] }, dev.id);
		await configure([dev]);
		const [next] = await send("谈谈“暗号”", { dev: ["好"] });
		assert.doesNotMatch(next.prompt, /个人资料|仅供内部/);
	}));

it("a second private question has the previous question and reply for that recipient only", () =>
	room(team, async ({ send }) => {
		await send("仅甲的问题", { dev: ["仅甲的答案"] }, dev.id);
		const [other] = await send("仅乙的问题", { "dev-qa": ["仅乙的答案"] }, qa.id);
		assert.doesNotMatch(other.prompt, /仅甲/);
		const [again] = await send("那刚才的条件呢", { dev: ["已确认"] }, dev.id);
		assert.doesNotMatch(again.prompt, /仅乙/);
		assert.match(again.prompt, /仅甲的问题[\s\S]+仅甲的答案/);
	}));

it("a public assignment does not overwrite a recipient's private thread", () =>
	room(team, async ({ send }) => {
		await send("约定私人前提", { dev: ["约定私人结论"] }, dev.id);
		const shared = await send("分工", { lead: [plan(dev.id), final("团队结论")], dev: ["团队依据"] });
		for (const call of shared) assert.doesNotMatch(call.prompt, /约定私人/);
		const [again] = await send("继续上次私下的话题", { dev: ["好"] }, dev.id);
		assert.match(again.prompt, /约定私人前提[\s\S]+约定私人结论/);
		assert.match(again.prompt, /团队结论/);
	}));

it("private history must not follow a reused id to a different executor", () =>
	room(team, async ({ configure, send }) => {
		await send("原执行器的请求", { dev: ["原执行器的回复"] }, dev.id);
		await configure([{ ...dev, model: "model-other" }, lead]);
		const [req] = await send("你好", { other: ["好"] }, dev.id);
		assert.doesNotMatch(req.prompt, /原执行器/);
	}));

it("member.output without a matching chat turn is not a previous answer", () =>
	room([{ ...dev, output: "未确认来源的流式输出" }, lead], async ({ send }) => {
		const [req] = await send("你好", { dev: ["好"] }, dev.id);
		assert.doesNotMatch(req.prompt, /未确认来源/);
	}));

it("private questions and answers remain absent in plan, work, review, ask and final, even for matching quotes", () =>
	room(team, async ({ send }) => {
		await send("私密提问 A", { dev: ["私密答复 A：蓝色"] }, dev.id);
		await send("私密提问 B", { "dev-qa": ["私密答复 B：黄色"] }, qa.id);
		const ask = JSON.stringify({ action: "ask", questions: [{ member: dev.id, question: "对照说明" }] });
		const calls = await send(
			"前端、质控分别解释“蓝色”和“黄色”",
			{
				lead: [plan(dev.id, qa.id), ask, final("结果")],
				dev: ["甲报告", "甲补充"],
				"dev-qa": ["乙报告"],
			},
			lead.id,
		);
		for (const call of calls) assert.doesNotMatch(call.prompt, /私密/);
		assert.match(calls.at(-1)!.prompt, /甲补充/);
	}));

it("a public quotation can select an older public answer in a single-member room", () =>
	room([dev], async ({ send }) => {
		await send("第一题", { dev: ["第一答：蓝色"] });
		await send("第二题", { dev: ["第二答"] });
		await send("私问", { dev: ["私答：蓝色"] }, dev.id);
		const [req] = await send("如何解释“蓝色”", { dev: ["原理"] });
		assert.match(req.prompt, /第一答/);
		assert.doesNotMatch(req.prompt, /私答/);
	}));

it("a private quotation selects the matching question and answer, never someone else's", () =>
	room(team, async ({ send }) => {
		await send("甲一问", { dev: ["甲一答：琥珀"] }, dev.id);
		await send("甲二问", { dev: ["甲二答"] }, dev.id);
		await send("乙一问", { "dev-qa": ["乙一答：琥珀"] }, qa.id);
		const [req] = await send("解释一下「琥珀」", { dev: ["好的"] }, dev.id);
		assert.match(req.prompt, /甲一问[\s\S]+甲一答/);
		assert.doesNotMatch(req.prompt, /乙一/);
	}));

it("a named worker or explicit quote retrieves its old public answer, not an intervening DM", () =>
	room(team, async ({ send }) => {
		await send("第一题", {
			lead: [plan(dev.id, qa.id), final("首轮结论")],
			dev: ["甲旧报告：银色"],
			"dev-qa": ["乙旧报告"],
		});
		await send("第二题", { lead: [direct("最新结论")] });
		await send("私问", { dev: ["私答：银色"] }, dev.id);
		const [named] = await send("问成员 1", { lead: [direct("回应")] });
		assert.match(named.prompt, /最新结论/);
		assert.match(named.prompt, /甲旧报告/);
		assert.doesNotMatch(named.prompt, /乙旧报告|私答|首轮结论/);
		const [quoted] = await send("解释 `银色`", { lead: [direct("好")] });
		assert.match(quoted.prompt, /甲旧报告/);
		assert.doesNotMatch(quoted.prompt, /乙旧报告|私答/);
	}));

it("an email or the substring pi in API does not recall all old reports", () =>
	room(team, async ({ send }) => {
		await send("第一题", { lead: [plan(dev.id, qa.id), final("结论")], dev: ["甲旧报告"], "dev-qa": ["乙旧报告"] });
		const [req] = await send("API contact: user@dev.example", { lead: [direct("好")] });
		assert.doesNotMatch(req.prompt, /旧报告/);
	}));

it("a longer @id is not a reference to the shorter id with the same prefix", () =>
	room(team, async ({ send }) => {
		await send("第一题", { lead: [plan(dev.id, qa.id), final("结论")], dev: ["甲旧报告"], "dev-qa": ["乙旧报告"] });
		const [req] = await send("请@dev-qa 说明", { lead: [direct("好")] });
		assert.match(req.prompt, /乙旧报告/);
		assert.doesNotMatch(req.prompt, /甲旧报告/);
	}));

it("a worker's promoted summary does not repeat the whole answer because of a progress header", () =>
	room(team, async ({ send }) => {
		const report = `唯一正文${"历史内容".repeat(125)}`;
		await send("描述", {
			lead: [JSON.stringify({ assignments: [{ member: dev.id, task: "描述" }], review: false })],
			dev: [`进展摘要：已整理\n${report}`],
		});
		const calls = await send("前端再说", { lead: [plan(dev.id), final("好")], dev: ["补充"] });
		for (const req of calls) assert.equal(req.prompt.split(report).length - 1, 1);
	}));

it("clipped task text cannot suppress a visible recent summary contained only in the omitted middle", () =>
	room([dev], async ({ configure, send }) => {
		const fact = "保留这个对交付很重要的中间条件";
		await configure([dev], `${"前".repeat(1400)}${fact}${"后".repeat(1500)}`);
		await send("第一题", { dev: [fact] });
		const [req] = await send("下面呢", { dev: ["好"] });
		assert.ok(req.prompt.includes(fact));
	}));

it("clipping history preserves emoji pairs and a quoted phrase straddling the head boundary", () =>
	room([dev], async ({ send }) => {
		await send("第一题", { dev: [`${"前".repeat(1199)}🟢特定词${"后".repeat(3000)}`] });
		const [req] = await send("解释一下“🟢特定词”", { dev: ["好"] });
		assert.ok(req.prompt.isWellFormed());
		assert.equal(req.prompt.split("🟢特定词").length - 1, 2);
	}));

it("preserves the current long request exactly once in each phase through review and a targeted clarification", () =>
	room(team, async ({ send }) => {
		const message = `从头🧭\n${"长段落内容及‘条件’。\n".repeat(6000)}末尾要求：只输出蓝色`;
		const calls = await send(message, {
			lead: [
				plan(dev.id),
				JSON.stringify({ action: "ask", questions: [{ member: dev.id, question: "请补充" }] }),
				final("好"),
			],
			dev: ["初步证据", "增量证据"],
		});
		for (const call of calls) assert.equal(call.prompt.split(message).length - 1, 1, call.phase ?? "worker");
	}));

it("many private turns and long repeated requests do not grow public follow-up prompts", () =>
	room(team, async ({ send }) => {
		const question = `重复请求${"🟢素材".repeat(500)}\n保留结尾`;
		await send(question, { lead: [direct("初始结论")] });
		for (let i = 0; i < 12; i++) {
			const [dm] = await send(`私问${i}-${question}`, { dev: [`私答${i}`] }, dev.id);
			assert.ok(dm.prompt.includes(question));
			assert.ok(dm.prompt.length < 6000);
		}
		const [publicCall] = await send(question, { lead: [direct("新结论")] });
		assert.doesNotMatch(publicCall.prompt, /私问|私答/);
		assert.equal(publicCall.prompt.split(question).length - 1, 1);
		assert.match(publicCall.prompt, /初始结论/);
		assert.ok(publicCall.prompt.length < question.length + 1500);
	}));

it("asking a worker directly after a lead-only turn retains its last public work", () =>
	room(team, async ({ send }) => {
		await send("第一题", { lead: [plan(dev.id), final("团队结论")], dev: ["自己的公开依据"] });
		await send("第二题", { lead: [direct("近期结论")] });
		const [dm] = await send("你的理由是什么？", { dev: ["好"] }, dev.id);
		assert.match(dm.prompt, /近期结论/);
		assert.match(dm.prompt, /自己的公开依据/);
	}));

it("when a single-member room expands, the new lead retains its prior public answer, not its DM", () =>
	room([dev], async ({ configure, send }) => {
		await send("题目", { dev: ["你的公开答案"] });
		await send("私人疑问", { dev: ["私人答案"] }, dev.id);
		await configure([dev, qa]);
		const [req] = await send("再说明", { dev: [direct("好")] }, dev.id);
		assert.equal(req.phase, "plan");
		assert.match(req.prompt, /你的公开答案/);
		assert.doesNotMatch(req.prompt, /私人/);
	}));

it("a quotation can refer to an older lead-only answer without replaying intervening turns", () =>
	room(team, async ({ send }) => {
		await send("一", { lead: [direct("原提议：选择橙色，便于辨认")] });
		await send("二", { lead: [direct("中间结论")] });
		await send("三", { lead: [direct("最新结论")] });
		await send("提及橙色", { dev: ["私下结论：橙色"] }, dev.id);
		const [req] = await send("为何“橙色”？", { lead: [direct("好")] });
		assert.match(req.prompt, /原提议/);
		assert.match(req.prompt, /最新结论/);
		assert.doesNotMatch(req.prompt, /中间结论|私下结论/);
	}));

it("a quoted constraint from an older public question is still available after a topic change", () =>
	room([qa], async ({ send }) => {
		await send("原来给出的约束：红色图标配白底", { "dev-qa": ["明白"] });
		await send("其他话题", { "dev-qa": ["好"] });
		const [req] = await send("回到“红色图标”，应配什么背景？", { "dev-qa": ["白底"] });
		assert.match(req.prompt, /红色图标配白底/);
	}));

it("a named worker's full answer already inside the summary should not be repeated to the lead", () =>
	room(team, async ({ send }) => {
		const fact = `独立证据${"说明".repeat(160)}`;
		await send("第一题", { lead: [plan(dev.id), final(`总评：${fact}。`)], dev: [fact] });
		const calls = await send("前端继续", { lead: [plan(dev.id), final("好")], dev: ["好"] });
		for (const req of calls) assert.equal(req.prompt.split(fact).length - 1, 1);
	}));

it("treats an address containing a worker's role as an email rather than a mention", () =>
	room([{ ...dev, role: "dev" }, lead], async ({ send }) => {
		await send("第一题", { lead: [plan(dev.id), final("结论")], dev: ["历史报告"] });
		const [req] = await send("请注明 ops@dev.example", { lead: [direct("好")] });
		assert.doesNotMatch(req.prompt, /历史报告/);
	}));

it("negative routing: an unknown or disabled DM target is never sent to the lead", () =>
	room([lead, { ...dev, harness: "" }, qa], async ({ send }) => {
		for (const target of ["missing", dev.id]) {
			await assert.rejects(send("仅限私聊", {}, target), (error) => isChordError(error, "invalid"));
		}
		const [req] = await send("普通问题", { lead: [direct("好")] });
		assert.doesNotMatch(req.prompt, /仅限私聊/);
	}));

it("full-length private input is sent once; later turns retain bounded, well-formed quote and tail excerpts", () =>
	room(team, async ({ send }) => {
		const message = `开头${"🧭".repeat(24000)}目标词紧邻的依据${"🧭".repeat(12000)}末尾要求`;
		const [dm] = await send(message, { dev: ["好的"] }, dev.id);
		assert.equal(dm.prompt.split(message).length - 1, 1);
		const [next] = await send("解释“目标词”", { dev: ["好"] }, dev.id);
		assert.match(next.prompt, /开头[\s\S]+紧邻的依据[\s\S]+末尾要求/);
		assert.ok(next.prompt.isWellFormed());
		assert.ok(next.prompt.length < 2500);
	}));
