import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { HarnessId, RunRequest } from "../runner.ts";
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

const task = "核验所有样本，保留结论相反的记录";
const assignment = (i: number) => `确认样本${i}的独立依据`;
const question = (i: number) => `复核样本${i}的增量`;
const note = (n: number) => `来源<${n}>保留`;
const done = JSON.stringify({ action: "final", final: "已对照" });
const isPart = (r: RunRequest) => r.prompt.startsWith("只读分段核验");

// One synthetic public turn. Identify parallel workers by model, never by completion order.
async function replay(
	reports: string[],
	options: {
		harness?: HarnessId;
		replies?: string[];
		failed?: number;
		notes?: (n: number) => string | null;
		request?: string;
		follow?: string;
	} = {},
) {
	const members = ["lead", ...reports.map((_, i) => `worker-${i}`)].map(
		(id, i): RoomMember => ({
			id,
			model: id,
			harness: options.harness ?? "pi",
			role: id,
			lead: i === 0,
			write: i === 0,
			instruction: "",
			status: "queued",
			output: "",
			error: "",
			durationMs: 0,
			costUsd: 0,
			tokens: 0,
		}),
	);
	const plan = JSON.stringify({ assignments: reports.map((_, i) => ({ member: i + 2, task: assignment(i) })) });
	const ask =
		options.replies &&
		JSON.stringify({
			action: "ask",
			questions: options.replies.map((_, i) => ({ member: i + 2, question: question(i) })),
		});
	const requests: RunRequest[] = [];
	const worked = new Set<number>();
	let n = 0;
	setRunner((req) => {
		requests.push(req);
		const i = members.findIndex((m) => m.id === req.model) - 1;
		let text: string | null;
		let ok = true;
		if (req.phase === "plan") text = plan;
		else if (isPart(req)) text = (options.notes ?? note)(++n);
		else if (req.phase === "review") text = ask ?? done;
		else if (req.phase === "final") text = done;
		else if (worked.has(i)) text = options.replies?.[i] ?? reports[i];
		else {
			worked.add(i);
			text = reports[i];
			ok = options.failed !== i;
		}
		ok &&= text !== null;
		return {
			done: Promise.resolve({
				ok,
				text,
				harness: req.harness,
				model: req.model ?? null,
				error: ok ? null : "interrupted",
				exitCode: ok ? 0 : 1,
				durationMs: 1,
				tokens: 31,
			}),
			stop() {},
		};
	});
	const person = await k.person("Ops");
	const room = await k.thingIn(k.pi);
	await k.role(k.pi, room, { kind: "person", person: person.person }, "participant");
	return k.holding(person, k.pi, room, async (ref, ctx) => {
		await ref.configure!({ task: options.request ?? task, members, cwd: "/work" }, ctx);
		await ref.start!(ctx);
		await until(ref.status!, (s) => s === "done", within("review", ctx));
		if (options.follow) {
			await ref.followUp!({ message: options.follow }, ctx);
			await until(ref.status!, (s) => s === "done", within("follow-up", ctx));
		}
		const chat = ref.chat!.value;
		const calls = chat.flatMap((e) => e.calls ?? []);
		assert.equal(calls.length, requests.length);
		assert.equal(
			ref.members!.value.reduce((sum, m) => sum + m.tokens, 0),
			31 * calls.length,
		);
		const work = requests.filter((r) => !r.phase);
		const parts = requests.filter(isPart);
		assert.ok(parts.every((r) => r.model === "lead" && r.phase === "review" && r.repair && !r.write));
		return {
			parts,
			work,
			calls,
			chat,
			requests,
			summary: chat.at(-1)!,
			review: requests.find((r) => r.phase === "review" && !isPart(r))?.prompt ?? "",
			final: requests.find((r) => r.phase === "final")?.prompt ?? "",
		};
	});
}

function coverage(parts: RunRequest[], report: string) {
	let cursor = 0;
	for (const { prompt } of parts) {
		const match = /报告片段（(\d+)–(\d+) \/ (\d+)）[^\n]*\n/.exec(prompt);
		assert.ok(match);
		const body = prompt.slice(match.index + match[0].length);
		assert.ok(body.length > 0 && body.length <= 22000 && body.isWellFormed());
		assert.ok(report.startsWith(body, cursor));
		assert.deepEqual(match.slice(1).map(Number), [cursor + 1, cursor + body.length, report.length]);
		cursor += body.length;
	}
	assert.equal(cursor, report.length);
}

for (const harness of ["pi", "opencode"] as const) {
	const limit = harness === "pi" ? 48000 : 28000;
	for (const size of [limit - 1, limit, limit + 1]) {
		it(`${harness}: ${size} characters use the full evidence allowance before splitting`, async () => {
			const report = `${"源".repeat(size - 1)}末`;
			const { parts, work, review, summary, chat } = await replay([report], { harness });
			assert.equal(parts.length, size > limit ? Math.ceil(size / 22000) : 0);
			if (parts.length) coverage(parts, report);
			else assert.ok(review.includes(report));
			assert.equal(work.length, 1);
			assert.ok(chat.some((e) => e.kind === "member" && e.text === report));
			assert.equal(summary.text, "已对照");
		});
	}
}

for (const [label, report] of [
	["CRLF", `${"段".repeat(17000)}\r\n`.repeat(9)],
	["short lines", "abc\n".repeat(44000)],
	["soft break before a surrogate", `${"首".repeat(21998)}\n${"中".repeat(21999)}🐳${"尾".repeat(131999)}`],
	["surrogate", `${"甲".repeat(21999)}🐳${"乙".repeat(65000)}🐝`],
	["exact multiple", "0123456789".repeat(17600)],
	["one more character", "界".repeat(66001)],
	["soft break near capacity", `${"样".repeat(16001)}\n`.repeat(10)],
]) {
	it(`covers each source unit once, using no extra calls for optional line breaks: ${label}`, async () => {
		const { parts, review, summary } = await replay([report, "另一名成员的阴性结果"]);
		assert.equal(parts.length, Math.ceil(report.length / 22000));
		coverage(parts, report);
		for (const [i, part] of parts.entries()) {
			assert.ok(part.prompt.includes(task) && part.prompt.includes(assignment(0)));
			assert.ok(review.includes(note(i + 1)));
		}
		assert.ok(review.includes("另一名成员的阴性结果"));
		assert.equal(summary.text, "已对照");
	});
}

for (const [label, answer] of [
	["empty", "  "],
	["blocked", "[BLOCKED] 样本未找到"],
	["failed", null],
] as const) {
	it(`stops on ${label} middle segment; no partial approval`, async () => {
		const raw = "甲".repeat(71000);
		const { parts, review, summary, chat } = await replay([raw], { notes: (i) => (i === 2 ? answer : note(i)) });
		assert.equal(parts.length, 2);
		assert.equal(summary.unverified, true);
		assert.equal(review, "");
		assert.ok(chat.some((e) => e.text === raw));
	});
}

it("does not spend eight calls on a report known not to fit", async () => {
	const raw = "巨".repeat(176001);
	const { parts, review, summary, chat } = await replay([raw]);
	assert.equal(parts.length, 0);
	assert.equal(summary.unverified, true);
	assert.equal(review, "");
	assert.ok(chat.some((e) => e.text === raw));
});

it("keeps oversized notes unverified rather than silently clipping the answer", async () => {
	const { review, summary } = await replay(["物".repeat(60000)], { notes: () => "核".repeat(18000) });
	assert.equal(review, "");
	assert.equal(summary.unverified, true);
});

it("preserves the larger report verbatim when one short review call suffices", async () => {
	const raw = "实".repeat(43000);
	const small = "验".repeat(10000);
	const { parts, review } = await replay([raw, small]);
	assert.equal(parts.length, 1);
	coverage(parts, small);
	assert.ok(review.includes(raw));
});

it("a failed worker cannot deliver partial stdout or replace failed work with an unrelated answer", async () => {
	const partial = "废".repeat(85000);
	const { parts, review, final, summary } = await replay([partial, "对照结果"], { failed: 0, replies: ["补齐结果"] });
	assert.equal(parts.length, 0);
	assert.equal(review, "");
	assert.equal(final, "");
	assert.ok(summary.unverified);
	assert.match(summary.text, /对照结果/);
	assert.ok(!summary.text.includes(partial));
});

for (const size of [24001, 48000, 64000, 154001]) {
	it(`charges one copy of ${size} repeated characters, retaining each assignment and raw delivery`, async () => {
		const raw = `独一编号${"实".repeat(size - 4)}`;
		const { parts, review, summary, chat } = await replay([raw, `  ${raw}\n`, raw]);
		assert.equal(parts.length, size <= 48000 ? 0 : Math.ceil(size / 22000));
		if (parts.length) coverage(parts, raw);
		else assert.equal(review.split(raw).length, 2);
		for (const i of [0, 1, 2]) assert.ok(review.includes(assignment(i)));
		assert.equal(chat.filter((e) => e.kind === "member").length, 3);
		assert.equal(summary.text, "已对照");
	});
}

it("does not deduplicate conflicting near-identical reports", async () => {
	const common = "同".repeat(11800);
	const reports = ["反例", "通过"].map((outcome) => `${common}${outcome}${common}`);
	const { review, final } = await replay(reports, { replies: ["回应反例"] });
	for (const raw of reports) assert.ok(review.includes(raw) && final.includes(raw));
});

for (const size of [30000, 108000]) {
	for (const suffix of ["", "\n新版结论相反", "\r\n新版结论相反"]) {
		it(`budgets only the actual follow-up delta for ${size} + ${JSON.stringify(suffix)}`, async () => {
			const raw = `检查${"本".repeat(size)}条`;
			const { parts, review, final, summary, chat } = await replay([raw], { replies: [raw + suffix] });
			assert.equal(parts.length, size < 48000 ? 0 : Math.ceil(raw.length / 22000));
			assert.ok(chat.some((e) => e.text === raw + suffix));
			assert.ok(final.includes(suffix ? suffix.trim() : "无增量"));
			assert.equal(
				review.split("### 成员结果")[1].split("\n\n请审阅")[0],
				final.split("### 成员结果")[1].split("\n\n### 追问")[0],
			);
			assert.equal(summary.text, "已对照");
		});
	}
}

it("includes the question with each oversized incremental response segment", async () => {
	const delta = "增".repeat(58000);
	const { parts, final, summary } = await replay(["初次结论"], { replies: [delta] });
	coverage(parts, delta);
	assert.ok(parts.every((p) => p.prompt.includes(question(0))));
	assert.ok(final.includes("初次结论") && final.includes(question(0)));
	for (const i of [1, 2, 3]) assert.ok(final.includes(note(i)));
	assert.equal(summary.text, "已对照");
});

it("shares one segment budget between review and follow-up", async () => {
	const { parts, final, summary } = await replay(["原".repeat(131000)], { replies: ["增".repeat(52000)] });
	assert.equal(parts.length, 6);
	assert.equal(final, "");
	assert.equal(summary.unverified, true);
});

it("does not spend the final budget on already verified notes", async () => {
	const delta = "增".repeat(10000);
	const { parts, final, summary } = await replay(["原".repeat(132000)], {
		replies: [delta],
		notes: (i) => (i <= 6 ? note(i) + "核".repeat(6500) : note(i)),
	});
	assert.equal(parts.length, 7);
	coverage(parts.slice(6), delta);
	for (let i = 1; i <= 7; i++) assert.ok(final.includes(note(i)));
	assert.equal(summary.text, "已对照");
});

it("attributes but does not replay duplicate increments across different questions", async () => {
	const delta = `样本数据${"证".repeat(26000)}`;
	const { parts, final } = await replay(["原始一", "原始二"], { replies: [delta, delta] });
	assert.equal(parts.length, 0);
	assert.equal(final.split(delta).length, 2);
	assert.ok(final.includes(question(0)) && final.includes(question(1)));
});

for (const size of [1201, 1202, 1208]) {
	it(`does not allege omission or lose content to save ${size - 1200} report characters`, async () => {
		const raw = `原件${"图".repeat(size - 2)}`;
		const { work } = await replay([raw], { follow: "请接续" });
		assert.ok(work.at(-1)!.prompt.includes(raw));
		assert.doesNotMatch(work.at(-1)!.prompt, /已截断/);
	});
}

it("keeps quoted evidence across the excerpt boundary without breaking emoji", async () => {
	const raw = `${"页".repeat(1199)}🐳关键数值${"录".repeat(5000)}`;
	const { work } = await replay([raw], { follow: "请查证「🐳关键数值」" });
	const body = work.at(-1)!.prompt.split("共享任务")[0];
	assert.ok(body.isWellFormed() && body.includes("🐳关键数值"));
	assert.ok(body.length < 2100);
});

it("does not count the untransmitted middle of an old request as already sent evidence", async () => {
	const raw = "编号1741的样本观察值为负数";
	const request = `${"前".repeat(3000)}${raw}${"后".repeat(3000)}`;
	const { work } = await replay([raw], { request, follow: "请重新查看成员2的结果" });
	assert.ok(work.at(-1)!.prompt.includes(raw));
});

it("does not send a tiny report to a model when a note alone would take more space", async () => {
	const raw = "长".repeat(47999);
	const { parts, review } = await replay([raw, "未通过"]);
	assert.equal(parts.length, 3);
	coverage(parts, raw);
	assert.ok(review.includes("未通过"));
});

it("finds two one-part reports instead of a three-part one; associates each note with the right worker", async () => {
	const raw = "原".repeat(45000);
	const smaller = ["甲".repeat(20000), "乙".repeat(20500)];
	const { parts, review } = await replay([raw, ...smaller]);
	assert.equal(parts.length, 2);
	assert.ok(review.includes(raw));
	for (const [i, source] of smaller.entries()) {
		const index = parts.findIndex((p) => p.prompt.includes(assignment(i + 1)));
		assert.notEqual(index, -1);
		coverage([parts[index]], source);
		assert.ok(
			review
				.split(assignment(i + 1))[1]
				.split("\n\n")[0]
				.includes(note(index + 1)),
		);
	}
});

it("does not let a padded duplicate push an otherwise feasible review over the cap", async () => {
	const raw = "录".repeat(176000);
	const { parts, summary } = await replay([`  ${raw}  `, raw]);
	coverage(parts, raw);
	assert.equal(summary.text, "已对照");
});

it("does not mistake a prefix for an unchanged answer", async () => {
	const correction = "结论通过率为零，须复核";
	const { final } = await replay(["结论通过"], { replies: [correction] });
	assert.ok(final.includes(correction));
});

it("does not approve a blocked supplement hidden behind a repeated report", async () => {
	const raw = "第一阶段完成";
	const { final, summary } = await replay([raw], { replies: [`${raw}\n[BLOCKED] 无法核对样本`] });
	assert.equal(final, "");
	assert.equal(summary.unverified, true);
});

it("keeps the quoted details even when the quote first occurs in the table of contents", async () => {
	const raw = `附表六${"甲".repeat(2300)}附表六：数值为429${"乙".repeat(2400)}`;
	const { work } = await replay([raw], { follow: "请解释「附表六」" });
	assert.ok(work.at(-1)!.prompt.includes("数值为429"));
});
