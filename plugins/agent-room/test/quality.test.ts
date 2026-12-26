import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest } from "../runner.ts";
import server, { setRunner } from "../server.ts";

// Scripted replay: invariant model choices, work products and call graph. No paid API access.
it("preserves conflicting evidence across review and metered follow-ups without re-sending stale reports", async () => {
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	const requests: RunRequest[] = [];
	const cast = ["主持", "实现", "测试", "性能", "文档", "兼容"].map(
		(role, i): RoomMember => ({
			id: `agent-${i}`,
			role,
			model: `fixed-${i}`,
			harness: "pi",
			lead: i === 0,
			instruction: "",
			write: i === 1,
			status: "queued",
			output: "",
			error: "",
			durationMs: 0,
			tokens: 0,
			costUsd: 0,
		}),
	);
	const plan = (ids: number[]) =>
		JSON.stringify({
			direct: false,
			review: true,
			assignments: ids.map((i) => ({ member: String(i + 1), task: `负责${cast[i].role}，提交依据` })),
		});
	const responses = [
		plan([1, 2, 3, 4, 5]),
		...cast.slice(1).map((m) => `${m.role}的旧报告：${"旧版已完成，路径见记录。".repeat(75)}`),
		JSON.stringify({ action: "final", final: "上轮结论：采用方案 B，保留回滚。" }),
		plan([1, 2]),
		"已修复：src/parser.ts:43，单测已通过",
		"反例：tests/edge.ts:9 仍会超时",
		JSON.stringify({ action: "ask", questions: [{ member: "2", question: "如何解释超时反例？" }] }),
		"发现竞争条件，仍需修复",
		JSON.stringify({ action: "final", final: "暂不发布" }),
	];
	setRunner((req) => {
		const text = responses[requests.length] ?? "";
		requests.push(req);
		return {
			done: Promise.resolve({
				ok: true,
				text,
				harness: req.harness,
				model: req.model ?? null,
				error: null,
				exitCode: 0,
				durationMs: 1,
				costUsd: 0.01,
				tokens: 100,
				cacheReadTokens: 30,
			}),
			stop() {},
		};
	});
	try {
		const person = await k.person("Ops");
		const room = await k.thingIn(k.pi);
		await k.role(k.pi, room, { kind: "person", person: person.person }, "participant");
		await k.holding(person, k.pi, room, async (ref, ctx) => {
			await ref.configure!({ task: "协作完成解析器变更，给出证据", members: cast, cwd: "/work" }, ctx);
			await ref.start!(ctx);
			await until(ref.status!, (s) => s === "done", within("first", ctx));
			await ref.followUp!({ message: "沿用上次决策，交叉检查新改动" }, ctx);
			await until(ref.status!, (s) => s === "done", within("second", ctx));
			const second = requests.slice(7);
			// The former broadcast preamble took 14,468 characters and copied old reports 15 times.
			assert.ok(second.reduce((n, r) => n + r.prompt.length, 0) < 8000);
			assert.ok(second.reduce((n, r) => n + (r.prompt.match(/的旧报告/g)?.length ?? 0), 0) <= 2);
			assert.deepEqual(
				second.map((r) => r.model),
				["fixed-0", "fixed-1", "fixed-2", "fixed-0", "fixed-1", "fixed-0"],
			);
			assert.match(second[0].prompt, /方案 B/);
			assert.doesNotMatch(second[0].prompt, /文档的旧报告/);
			for (const evidence of ["src/parser.ts:43", "tests/edge.ts:9", "如何解释超时反例", "仍需修复"])
				assert.ok(second[5].prompt.includes(evidence), evidence);
			const ledger = ref.chat!.value.filter((e) => e.kind === "user").map((e) => e.calls ?? []);
			assert.deepEqual(
				ledger.map((l) => l.length),
				[7, 6],
			);
			assert.deepEqual(
				ledger[1].map((c) => c.phase),
				["plan", "work", "work", "review", "work", "final"],
			);
			assert.equal(
				ledger.flat().reduce((n, c) => n + (c.cacheReadTokens ?? 0), 0),
				390,
			);
			assert.equal(ref.members!.value[0].costUsd, 0.05);
			assert.equal(ref.chat!.value.at(-1)?.text, "暂不发布");
			responses.push(
				"仅定向：内部讨论资料",
				plan([1, 2]),
				"已修复",
				"独立复测通过",
				JSON.stringify({ action: "final", final: "复测通过" }),
			);
			const long = `${"补充背景。".repeat(480)}末尾条件：输出必须带版本号`;
			await ref.followUp!({ memberId: "agent-1", message: long }, ctx);
			await until(ref.status!, (s) => s === "done", within("private", ctx));
			assert.ok(requests[13].prompt.includes(long));
			await ref.followUp!({ message: `${long}，请实现和测试成员交叉核验。` }, ctx);
			await until(ref.status!, (s) => s === "done", within("public", ctx));
			assert.equal(requests.length, 18);
			for (const req of requests.slice(14)) {
				assert.ok(req.prompt.includes(long));
				assert.doesNotMatch(req.prompt, /内部讨论资料/);
			}
		});
	} finally {
		await k.close();
	}
});
