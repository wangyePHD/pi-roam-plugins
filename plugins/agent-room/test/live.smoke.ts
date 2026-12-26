// Opt-in ONLY. No user data or user project, no writes or built-in tools. Uses the
// local Pi CLI account and is deliberately outside the ordinary test globs.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import { startRun } from "../runner.ts";
import server, { setRunner } from "../server.ts";

it("real Pi: two independent members, lead checks both facts", { skip: process.env.ROOM_LIVE !== "yes" }, async () => {
	const cwd = mkdtempSync(join(tmpdir(), "ar-live-"));
	const model = "openai-codex/gpt-6.3-astra";
	const members = ["编排者", "数据员", "规则员"].map((role, i) => ({
		id: `m${i}`,
		role,
		lead: i === 0,
		model,
		harness: "pi",
		write: false,
		instruction: "全程只使用用户给出的合成数据，不调用任何工具。",
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		costUsd: 0,
		tokens: 0,
	}));
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	let n = 0;
	setRunner((req, preview) => {
		if (++n > 6 || req.model !== model || req.write || req.cwd !== cwd) throw Error("smoke test guard");
		return startRun({ ...req, repair: true, effort: "xhigh", timeoutSec: 100 }, preview);
	});
	try {
		const user = await k.person("Smoke");
		const room = await k.thingIn(k.pi);
		await k.role(k.pi, room, { kind: "person", person: user.person }, "participant");
		await k.holding(user, k.pi, room, async (ref, ctx) => {
			await ref.configure!(
				{
					task: "请分别派数据员计算三笔订单金额 17、26、38 元的总和，规则员独立检查“单笔至少20元才合格”的不合格笔数。两人各自回复80字内。编排者核验两份交付后用「合计XX元；不合格X笔」给最终结论，仅使用题面，不调用工具。",
					members,
					cwd,
				},
				ctx,
			);
			await ref.start!(ctx);
			await until(ref.status!, (s) => s === "done", within("real CLI", ctx));
			const chat = ref.chat!.value;
			const last = chat.at(-1);
			console.info(
				"SMOKE",
				JSON.stringify({
					calls: chat[0].calls?.map((c) => [c.phase, c.ok, c.tokens, c.cacheReadTokens]),
					accepted: !last?.unverified,
					summary: last?.unverified ? "not accepted" : last?.text.slice(0, 110),
				}),
			);
			assert.equal(last?.kind, "summary");
			assert.ok(!last?.unverified);
			assert.match(last?.text ?? "", /81\s*元/);
			assert.match(last?.text ?? "", /1\s*笔/);
			assert.equal(new Set(chat.filter((e) => e.kind === "member").map((e) => e.memberId)).size, 2);
			assert.ok(chat[0].calls?.some((c) => c.phase === "review" && c.ok));
		});
	} finally {
		await k.close();
		rmSync(cwd, { recursive: true, force: true });
	}
});
