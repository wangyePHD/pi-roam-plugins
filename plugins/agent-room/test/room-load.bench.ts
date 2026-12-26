// Non-billable end-to-end load matrix. Run with npm run bench. Synthetic bodies are
// deliberately deterministic so versions can be compared on exactly the same evidence.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import server, { type Runner, setRunner } from "../server.ts";

const cases = [
	"direct",
	"pair",
	"parallel",
	"repair",
	"cross",
	"long",
	"overlap",
	"private",
	"fan-in",
	"long-task",
] as const;
const widths = [3, 4, 6, 10, 20];
const copies = Number(process.env.ROOM_COPIES ?? 2);
const origins = ["pi", "codex", "claude", "mcode", "opencode", "dsh"];
function roster(n: number, lane: number): RoomMember[] {
	return Array.from({ length: n }, (_, i) => ({
		id: `m${i}`,
		model: `lane-${lane}-${i}`,
		role: i ? `岗位${i}` : "主持",
		lead: i === 0,
		write: false,
		harness: origins[(lane + i) % origins.length],
		instruction: "",
		status: "queued",
		output: "",
		error: "",
		tokens: 0,
		costUsd: 0,
		durationMs: 0,
	}));
}
function quantile(xs: number[], q: number) {
	return Number([...xs].sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))].toFixed(2));
}

it("isolated room matrix: fixed work, fixed evidence, no fake success, no unassigned calls", async () => {
	assert.ok(Number.isSafeInteger(copies) && copies >= 1 && copies <= 50);
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	const times: number[] = [];
	const samples: Record<string, string[]> = {};
	let invocations = 0;
	let total = 0;
	let bytes = 0;
	const routes = new Map<number, Runner>();
	setRunner((req, cb) => {
		const lane = Number(req.model?.split("-")[1]);
		const run = routes.get(lane);
		if (!run) throw Error("unknown room");
		return run(req, cb);
	});
	const start = performance.now();
	try {
		// Reuse the host; a distinct room per lane/batch keeps the transcript depth bounded.
		for (let cycle = 0; cycle < copies; cycle++)
			await Promise.all(
				widths.map(async (width, lane) => {
					const user = await k.person(`bench-${cycle}-${lane}`);
					const room = await k.thingIn(k.pi);
					await k.role(k.pi, room, { kind: "person", person: user.person }, "participant");
					await k.holding(user, k.pi, room, async (ref, ctx) => {
						const members = roster(width, lane);
						await ref.configure!({ members, cwd: "/work", task: "产品研究" }, ctx);
						for (const name of cases) {
							const tag = `[${cycle}.${lane}.${name}]`;
							const prompt =
								name === "direct"
									? `${tag} 一加一等于几？`
									: name === "private"
										? `${tag} 仅定向回答暗号`
										: `${tag} 协作研究产品，交付证据和风险。${name === "long-task" ? "完整条件：数据按地区分类，保留精度和原单位。".repeat(120) : ""}末尾验收条件${tag}`;
							const count = name === "parallel" || name === "fan-in" ? width - 1 : name === "pair" ? 1 : 2;
							const ids = Array.from({ length: count }, (_, i) => i + 1);
							const tasks = ids.map((i) => ({
								member: `m${i}`,
								task: `职责${i}：分析第${i}项，提供证据。${name === "overlap" || name === "long-task" ? prompt : ""}`,
							}));
							const report = (i: number) =>
								`交付 #${i} ${tag} ${name === "long" ? "案例对比与依据。".repeat(i === 1 ? 1050 : 360) : ""}关键证据-${i}-${tag}。风险：样本未经复现。`;
							const asked = name === "fan-in" ? ids : name === "cross" ? [1] : [];
							const inputs: string[] = [];
							const phases: string[] = [];
							const seen = new Set<number>();
							const second = new Set<number>();
							let reviews = 0;
							routes.set(lane, (req, preview) => {
								const i = Number(req.model?.split("-")[2]);
								inputs.push(req.prompt);
								phases.push(req.phase ?? "work");
								let text = "";
								if (req.phase === "plan")
									text = JSON.stringify(
										name === "direct"
											? { assignments: [], direct: true, review: false, answer: "2" }
											: { assignments: tasks, review: true, direct: false },
									);
								else if (req.phase === "review" || req.phase === "final") {
									reviews++;
									if (name === "repair" && reviews === 1) text = "不是 JSON";
									else if (asked.length && reviews === 1)
										text = JSON.stringify({
											action: "ask",
											questions: asked.map((j) => ({
												member: `m${j}`,
												question: `核对风险-${j}，只给增量`,
											})),
										});
									else text = JSON.stringify({ action: "final", final: `已核对${tag}` });
								} else if (name === "private") text = `私密标识-${tag}`;
								else if (seen.has(i)) {
									second.add(i);
									text = `补证-${i}-${tag}`;
								} else {
									seen.add(i);
									text = report(i);
								}
								if (name === "parallel") for (let c = 0; c < 8; c++) preview?.(`进度${c}`);
								return {
									done: Promise.resolve({
										harness: req.harness,
										model: req.model ?? null,
										text,
										ok: true,
										exitCode: 0,
										error: null,
										durationMs: 1,
										tokens: 13,
										cacheReadTokens: 3,
									}),
									stop() {},
								};
							});
							const t = performance.now();
							await ref.followUp!({ message: prompt, ...(name === "private" ? { memberId: "m1" } : {}) }, ctx);
							await until(ref.status!, (s) => s === "done", within(tag, ctx));
							times.push(performance.now() - t);
							const chat = ref.chat!.value;
							const turn = chat.findLast((e) => e.kind === "user")!;
							assert.equal(turn.text, prompt);
							assert.equal(turn.calls?.length, inputs.length, tag);
							assert.ok(!chat.at(-1)?.unverified, tag);
							if (name === "private" || name === "direct") {
								assert.equal(inputs.length, 1, tag);
								assert.equal(chat.at(-1)?.text, name === "private" ? `私密标识-${tag}` : "2");
							} else {
								assert.equal(chat.at(-1)?.text, `已核对${tag}`);
								assert.equal(
									inputs.length,
									2 + count + (asked.length ? asked.length + 1 : 0) + (name === "repair" ? 1 : 0),
									tag,
								);
								assert.deepEqual(
									[...seen].sort((a, b) => a - b),
									ids,
									tag,
								);
								assert.deepEqual(
									[...second].sort((a, b) => a - b),
									asked,
									tag,
								);
								for (const p of inputs) {
									assert.ok(p.includes(prompt), `lost user text ${tag}`);
									assert.ok(!p.includes("私密标识-"), `leaked private data ${tag}`);
								}
								const last = inputs.at(-1) ?? "";
								for (const id of ids) assert.ok(last.includes(report(id)), `lost report ${tag} ${id}`);
								for (const j of asked) assert.ok(last.includes(`补证-${j}-${tag}`), `lost delta ${tag}`);
							}
							assert.equal(
								turn.calls?.reduce((n, c) => n + c.tokens, 0),
								inputs.length * 13,
								tag,
							);
							if (cycle === 0) samples[`${width}/${name}`] = inputs;
							total++;
							invocations += phases.length;
							for (const p of inputs) bytes += Buffer.byteLength(p);
						}
					});
				}),
			);
	} finally {
		await k.close();
	}
	assert.equal(total, widths.length * cases.length * copies);
	const wallMs = performance.now() - start;
	if (process.env.ROOM_DUMP) writeFileSync(process.env.ROOM_DUMP, JSON.stringify(samples));
	console.info(
		"MATRIX",
		JSON.stringify({
			rooms: copies * widths.length,
			turns: total,
			calls: invocations,
			promptBytes: bytes,
			wallMs: Math.round(wallMs),
			turnsPerSec: Math.round((total * 1000) / wallMs),
			p50ms: quantile(times, 0.5),
			p95ms: quantile(times, 0.95),
			p99ms: quantile(times, 0.99),
		}),
	);
});
