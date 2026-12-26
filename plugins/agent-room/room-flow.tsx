import { memo, type ReactNode, useMemo, useState } from "react";
import type { ChatEntry, RoomMember } from "./contract.ts";
import s from "./flow.module.css";
import { replyDigest, taskDigest } from "./flow-digest.ts";
import { unresolved } from "./review-status.ts";
import { Progress } from "./room-progress.tsx";
import { Avatar, memberLabel } from "./room-shared.tsx";

type Row = { id: string; name: string; number: number; task: string; answer?: ChatEntry };
type Batch = { plan?: ChatEntry; rows: Row[] };
type Turn = { user: ChatEntry; events: ChatEntry[] };
export function splitTurns(entries: readonly ChatEntry[]) {
	const turns: Turn[] = [];
	for (const e of entries) {
		if (e.kind === "user") turns.push({ user: e, events: [] });
		else turns.at(-1)?.events.push(e);
	}
	return turns;
}
function decode(text: string) {
	try {
		return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
	} catch {
		return null;
	}
}
// Reconstruct each dispatch separately: a worker can respond again in a later round.
function batches(events: readonly ChatEntry[], members: readonly RoomMember[]) {
	const result: Batch[] = [];
	for (const e of events) {
		if (e.kind === "plan") {
			const rows: Row[] = [];
			const assignments = decode(e.text)?.assignments;
			let roster = members.map((m) => ({ id: m.id, role: m.role }));
			if (e.roster) {
				try {
					const saved = JSON.parse(e.roster);
					if (Array.isArray(saved) && saved.every((m) => typeof m?.[0] === "string" && typeof m?.[4] === "string"))
						roster = saved.map((m) => ({ id: m[0], role: m[4] }));
				} catch {
					/* old plan */
				}
			}
			if (Array.isArray(assignments))
				for (const a of assignments) {
					if (typeof a?.task !== "string") continue;
					const token = String(a.member ?? "").trim();
					const matches = roster.filter((m) => m.id === token || m.role.trim() === token);
					const m = /^\d+$/.test(token)
						? roster[Number(token) - 1]
						: matches.length === 1
							? matches[0]
							: undefined;
					const id = m?.id ?? `unknown-${rows.length}`;
					if (rows.some((row) => row.id === id)) continue;
					const number = m ? roster.indexOf(m) + 1 : 0;
					rows.push({ id, number, name: m?.role.trim() || `成员 ${number || token.slice(0, 12)}`, task: a.task });
				}
			result.push({ plan: e, rows });
		} else if (e.kind === "member" || e.kind === "summary") {
			const batch = result.at(-1);
			const row = batch?.rows.find((r) => r.id === e.memberId && !r.answer);
			if (row) {
				row.answer = e;
				continue;
			}
			if (e.kind === "summary") continue;
			const n = members.findIndex((m) => m.id === e.memberId) + 1;
			const extra = {
				id: e.memberId,
				number: n,
				name: memberLabel(members[n - 1], n),
				task: e.assignment ?? "",
				answer: e,
			};
			if (!batch || batch.rows.some((r) => r.id === e.memberId)) result.push({ rows: [extra] });
			else batch.rows.push(extra);
		}
	}
	return result;
}
function stateOf(row: Row, live: boolean, members: readonly RoomMember[]) {
	const text = row.answer?.text;
	if (text !== undefined) {
		if (!text.trim() || /^（失败）|^（没有输出）/.test(text)) return "失败";
		if (/^（已停止）/.test(text)) return "已停止";
		if (row.answer?.unverified || /^\s*\[BLOCKED\]/i.test(text) || /最接近的候选实现/.test(text.slice(0, 1200)))
			return "受阻";
		return "已回复";
	}
	if (!live) return "未交付";
	const status = members.find((m) => m.id === row.id)?.status;
	return status === "running" ? "进行中" : status === "failed" ? "失败" : status === "stopped" ? "已停止" : "等待中";
}
// Reports can be long. A new dispatch must not re-parse earlier reports.
const Lane = memo(function Lane({
	id,
	name,
	number,
	task,
	answer,
	summary,
	entry,
	state,
}: {
	id: string;
	name: string;
	number: number;
	task: string;
	answer?: string;
	summary: boolean;
	entry?: string;
	state: string;
}) {
	const title = task && taskDigest(task.replace(/^(补做未完成项|补证与交叉核验)：/, ""));
	const digest = summary ? "结果见下方结论" : answer !== undefined ? replyDigest(answer, task) : "";
	return (
		<div className={s.lane} data-entry={entry} data-status={state}>
			<div className={s.identity}>
				<Avatar number={number} size={21} />
				<b>{name}</b>
				<small>{state}</small>
			</div>
			{title && <div className={s.topic}>{title}</div>}
			{state === "进行中" && <Progress id={id} name={name} />}
			{digest && <div className={s.digest}>{digest}</div>}
		</div>
	);
});

function Wire({ rows, right, live, states }: { rows: Row[]; right?: boolean; live: boolean; states: string[] }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className={s.wires}>
			{rows.map((r, i) => {
				const y = ((i + 0.5) * 100) / rows.length;
				const status = states[i];
				const d = right ? `M0 ${y} C55 ${y} 45 50 100 50` : `M0 50 C55 50 45 ${y} 100 ${y}`;
				const moving = live && (right ? status === "已回复" : status === "进行中");
				return (
					<g
						key={r.id}
						data-signal={
							right && !r.answer
								? "idle"
								: status === "受阻" || status === "失败"
									? "warn"
									: right
										? "return"
										: "sent"
						}
					>
						<path d={d} />
						{moving && <path d={d} className={s.motion} />}
					</g>
				);
			})}
		</svg>
	);
}
function Glyph({ kind }: { kind: "flow" | "check" | "wait" | "alert" }) {
	return (
		<svg
			width="17"
			height="17"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path
				d={
					{
						flow: "M3 9h5v6H3zM16 3h5v5h-5zM16 16h5v5h-5zM8 12h4M16 5.5h-4v13h4",
						check: "M5 12l5 5 9-10",
						wait: "M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
						alert: "M12 7v6m0 3v.5 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
					}[kind]
				}
			/>
		</svg>
	);
}
export function Workflow({
	turn,
	members,
	lead,
	live,
	raw,
}: {
	turn: Turn;
	members: readonly RoomMember[];
	lead: RoomMember;
	live: boolean;
	raw: () => ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const { user, events } = turn;
	const groups = useMemo(() => batches(events, members), [events, members]);
	const end = events.findLast((e) => e.kind === "summary");
	const latest = groups.at(-1);
	const rows = groups.flatMap((g) => g.rows);
	const planning = live && !groups.length && !user.resumeFrom && !end;
	const followUp = latest?.rows.some((row) => row.task.startsWith("补证与交叉核验：")) || groups.length > 1;
	const resumedReview = user.resumeFrom && user.calls?.[0]?.phase === "review";
	const finalReview = user.calls?.some((c) => c.phase === "final");
	const partial = end && !end.unverified && unresolved(end.text);
	const phase = end
		? end.unverified
			? "未核验"
			: partial
				? "部分核验"
				: "已交付"
		: !live
			? "已结束"
			: planning
				? "正在规划"
				: latest?.rows.some((r) => !r.answer)
					? followUp
						? "正在补证"
						: latest.rows.length > 1
							? "并行执行中"
							: "执行中"
					: followUp
						? "正在终审"
						: "正在审阅";
	const owner = groups[0]?.plan?.memberId;
	const leader = owner ? members.find((m) => m.id === owner) : lead;
	const leadNum = leader ? members.indexOf(leader) + 1 : 0;
	const reviewed = user.calls?.some((c) => c.phase === "review" || c.phase === "final");
	const total = rows.length;
	return (
		<section className={s.canvas} aria-label="协作流程" data-workflow="" data-live={live}>
			<div className={s.head}>
				<Glyph kind="flow" />
				<b>协作流程</b>
				<span aria-live="polite" data-warn={!!end?.unverified || partial}>
					{phase}
				</span>
				<small>
					{total
						? `${rows.filter((r) => r.answer).length} / ${total} 已回应`
						: user.resumeFrom
							? "接续上轮"
							: "编排者处理"}
				</small>
			</div>
			<div className={s.field}>
				{(groups.length ? groups : [{ rows: [], plan: undefined }]).map(({ rows, plan }, i) => {
					const last = i === groups.length - 1 || !groups.length;
					const active = last && live;
					const warn = last && (!!end?.unverified || !!partial);
					const done = last && end && !warn;
					const noTasks = !rows.length;
					const states = rows.map((r) => stateOf(r, active, members));
					const reviewing =
						active && !end && !planning && rows.every((r) => r.answer) && lead.status === "running";
					const action =
						i > 0 || rows.some((r) => r.task.startsWith("补证与交叉核验："))
							? "定向补证"
							: user.resumeFrom
								? "继续核验"
								: noTasks
									? planning
										? "任务规划"
										: "直接处理"
									: "任务分派";
					const result = !last
						? "要求补证"
						: warn
							? partial
								? "仍有未核验项"
								: "未通过验收"
							: done
								? "结论已交付"
								: !active
									? "未交付"
									: planning
										? "等待分派"
										: rows.some((r) => !r.answer)
											? "等待回复"
											: "核对结果";
					return (
						<div className={s.map} key={plan?.id ?? i} data-entry={plan?.id}>
							<div className={s.node} data-live={active && planning}>
								<Avatar number={leadNum} size={26} />
								<b>{leader ? memberLabel(leader, leadNum) : "编排者"}</b>
								<small>{action}</small>
								{active && planning && (
									<Progress id={lead.id} name={lead.role || "编排者"} phase="plan" compact />
								)}
							</div>
							{noTasks ? (
								<span className={s.direct}>→</span>
							) : (
								<Wire rows={rows} live={active} states={states} />
							)}
							<div className={s.lanes}>
								{noTasks ? (
									<div className={s.placeholder}>
										{planning
											? "分析需求，确定分工"
											: user.resumeFrom
												? "复用已有成果"
												: plan && !decode(plan.text)
													? taskDigest(plan.text)
													: phase}
									</div>
								) : (
									rows.map((row, j) => (
										<Lane
											key={row.id}
											id={row.id}
											name={row.name}
											number={row.number}
											task={row.task}
											state={states[j]}
											answer={row.answer?.text}
											summary={row.answer?.kind === "summary"}
											entry={row.answer === end ? undefined : row.answer?.id}
										/>
									))
								)}
							</div>
							{noTasks ? (
								<span className={s.direct}>→</span>
							) : (
								<Wire rows={rows} right live={reviewing} states={states} />
							)}
							<div
								className={s.node}
								data-end={warn ? "warn" : done ? "ok" : "pending"}
								data-live={reviewing && !planning}
							>
								<span>
									<Glyph kind={warn ? "alert" : done ? "check" : "wait"} />
								</span>
								<b>
									{!last
										? "审阅反馈"
										: finalReview || (active && followUp)
											? "编排者终审"
											: reviewed || (!noTasks && live)
												? "编排者审阅"
												: "结果汇总"}
								</b>
								<small>{result}</small>
								{reviewing && (
									<Progress
										id={lead.id}
										name={lead.role || "编排者"}
										phase={followUp ? "final" : "review"}
										compact
									/>
								)}
							</div>
						</div>
					);
				})}
			</div>
			<div className={s.foot}>
				<span>
					{resumedReview && followUp
						? `复审 → ${new Set(rows.map((r) => r.id)).size} 人补证${finalReview ? " → 终审" : ""}`
						: groups.length > 1
							? `已追加 ${groups.length - 1} 轮补证`
							: user.resumeFrom
								? "接续已有成果"
								: total > 1
									? `${new Set(rows.map((r) => r.id)).size} 位成员参与执行`
									: total
										? "按需分派"
										: "任务进度"}
				</span>
				{end && !end.unverified && (
					<button
						type="button"
						className={s.toResult}
						onClick={(e) =>
							e.currentTarget
								.closest("[data-workflow]")
								?.nextElementSibling?.scrollIntoView?.({ block: "start", behavior: "instant" })
						}
					>
						查看结论 ↓
					</button>
				)}
				<button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
					{open ? "收起原始记录" : "查看原始记录"}
					<span aria-hidden="true">{open ? "⌃" : "⌄"}</span>
				</button>
			</div>
			{open && <div className={s.raw}>{raw()}</div>}
		</section>
	);
}
