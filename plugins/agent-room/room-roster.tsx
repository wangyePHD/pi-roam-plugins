import { useMemo } from "react";
import type { ChatEntry, RoomMember } from "./contract.ts";
import { replyDigest, taskDigest } from "./flow-digest.ts";
import { HARNESS_INFO } from "./models.ts";
import { unresolved } from "./review-status.ts";
import s from "./room.module.css";
import { recentLimit, teamLead, timeline } from "./room-feed.tsx";
import { MiniBar } from "./room-progress.tsx";
import { Avatar, memberLabel, modelName } from "./room-shared.tsx";
import flow from "./roster-flow.module.css";

const paths = {
	panel: "M3 5h18v14H3zM15 5v14",
	settings: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
	close: "M6 6l12 12M6 18 18 6",
	folder: "M3 6h7l2 2h9v11H3z",
	add: "M5 12h14M12 5v14",
	send: "M12 20V4m-7 7 7-7 7 7",
	stop: "M6 6h12v12H6z",
	back: "M19 12H5m6-6-6 6 6 6",
	chat: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
	team: "M3 7h6v6H3zM15 11h6v6h-6zM9 10h3v4h3",
};
export function Icon({ name }: { name: keyof typeof paths }) {
	return (
		<svg
			aria-hidden="true"
			width="17"
			height="17"
			viewBox="0 0 24 24"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.65"
			fill="none"
		>
			<path d={paths[name]} />
		</svg>
	);
}
export const statusText: Record<string, string> = {
	idle: "待开始",
	queued: "等待中",
	running: "运行中",
	done: "已结束",
	unverified: "未核验",
	failed: "失败",
	stopped: "已停止",
};

// A direct question starts a separate turn. It must not replace the public team's
// last result, even when the server has already updated the recipient's status.
function turns(chat: readonly ChatEntry[], recipient: string) {
	let latest: ChatEntry[] = [];
	let shared = latest;
	const visible: ChatEntry[] = [];
	for (const entry of chat) {
		if (entry.kind === "user") {
			latest = [];
			if (!entry.memberId) shared = latest;
		} else if (entry.kind !== "plan" && entry.kind !== "member" && entry.kind !== "summary") {
			continue;
		}
		latest.push(entry);
		if (latest === shared || (recipient && latest[0].memberId === recipient && entry.memberId === recipient)) {
			visible.push(entry);
		}
	}
	return { latest, shared, visible };
}

function result(entry: ChatEntry) {
	if (entry.kind === "summary" && !entry.unverified && unresolved(entry.text))
		return { tone: "unverified", text: "部分核验" };
	if (entry.unverified) return { tone: "unverified", text: "未核验" };
	if (/^\s*\[BLOCKED\]/i.test(entry.text) || entry.text.slice(0, 1200).includes("最接近的候选实现")) {
		return { tone: "unverified", text: "受阻" };
	}
	if (entry.kind === "plan") return { tone: "plan", text: "已规划" };
	if (!entry.text.trim() || /^（失败）|^（没有输出）/.test(entry.text)) return { tone: "failed", text: "失败" };
	if (entry.text === "（已停止）") return { tone: "stopped", text: "已停止" };
	return { tone: "done", text: entry.kind === "summary" ? "已汇总" : "已回复" };
}

// Index each member's last result and call once, not once per stream tick.
function indexTurn(turn: ChatEntry[]) {
	const request = turn[0]?.kind === "user" ? turn[0] : undefined;
	const calls = new Map(request?.calls?.map((c) => [c.memberId, c]));
	const results = new Map<string, { plan: boolean; state: ReturnType<typeof result> }>();
	for (let i = turn.length - 1; i >= 0; i--) {
		const e = turn[i];
		if (e.kind !== "user" && !results.has(e.memberId)) {
			results.set(e.memberId, { plan: e.kind === "plan", state: result(e) });
		}
	}
	return { request, calls, results };
}

function progress(
	member: RoomMember,
	lead: boolean,
	turn: ReturnType<typeof indexTurn>,
	active: boolean,
	legacy: boolean,
) {
	const { request, results, calls } = turn;
	const last = results.get(member.id);
	const call = calls.get(member.id);
	// Public follow-ups don't reset the other members. Only running is live;
	// completed work must be backed by this turn's entries or call ledger.
	if (active && member.status === "running") {
		const reviewing = last?.plan || request?.resumeFrom;
		return { tone: "running", text: lead ? (reviewing ? "审阅中" : "规划中") : "处理中" };
	}
	if (last) return last.state;
	if (call) return call.ok ? { tone: "done", text: "已结束" } : { tone: "failed", text: "失败" };
	if (legacy && statusText[member.status] && !["queued", "running"].includes(member.status)) {
		return { tone: member.status, text: statusText[member.status] };
	}
	return { tone: "idle", text: active ? "待命" : request ? "未参与" : "就绪" };
}

// A stream update only changes the member list. Derive recent activity (including
// the expensive report digests) when chat or its visibility actually changes.
function activity(chat: readonly ChatEntry[], selected: string, leadView: boolean) {
	const { latest, shared, visible } = turns(chat, leadView ? "" : selected);
	const entries = timeline(visible, selected, false, leadView);
	const events = [];
	let question: ChatEntry | undefined;
	for (let i = entries.length - 1; i >= 0 && events.length < recentLimit; i--) {
		const e = entries[i];
		if (e.kind === "dispatch") continue;
		if (e.kind === "user" || e.kind === "background") {
			question = undefined;
			continue;
		}
		if (!question) {
			let j = i - 1;
			while (j >= 0 && entries[j].kind !== "user" && entries[j].kind !== "background") j--;
			question = entries[j];
		}
		const task = e.assignment || question?.text || "";
		// A blocked summary can include copies of earlier, successful reports.
		const digest =
			e.kind === "plan" ? taskDigest(task) : replyDigest(e.unverified ? e.text.split("\n\n", 1)[0] : e.text, task);
		events.push({ e, question, digest, state: result(e) });
	}
	const team = indexTurn(shared);
	return { latest: latest === shared ? team : indexTurn(latest), shared: team, events };
}

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

export function Roster({
	jump,
	members,
	selected,
	select,
	chat,
	running,
	settings,
	close,
}: {
	jump: (id: string) => void;
	members: readonly RoomMember[];
	selected: string;
	select: (id: string) => void;
	chat: readonly ChatEntry[];
	running: boolean;
	settings: () => void;
	close: () => void;
}) {
	const current = members.find((m) => m.id === selected);
	const lead = teamLead(members);
	const leadView = selected === lead?.id;
	const recipient = leadView ? "" : selected;
	const { latest, shared, events } = useMemo(() => activity(chat, selected, leadView), [chat, selected, leadView]);
	const direct = latest !== shared && latest.request?.memberId === recipient;
	return (
		<aside className={s.roster} aria-label="协作动态">
			<div className={s.section}>
				协作成员 <span>{members.length}</span>
				<button type="button" className={s.btn} onClick={close} title="收起成员" aria-label="收起成员">
					<Icon name="close" />
				</button>
			</div>
			<button type="button" className={s.person} aria-pressed={!selected} onClick={() => select("")}>
				<Icon name="chat" />
				主会话
			</button>
			{members.map((m, i) => {
				const harness = HARNESS_INFO.find((h) => h.id === m.harness)?.title;
				const label = memberLabel(m, i + 1);
				const turn = direct && m === current ? latest : shared;
				const state = progress(m, m === lead, turn, running && turn === latest, !chat.length);
				return (
					<button
						type="button"
						key={m.id}
						className={s.person}
						aria-label={`查看 ${label} 的会话`}
						aria-pressed={m.id === selected}
						onClick={() => select(m.id)}
						title={`${harness} · ${modelName(m)} · ${state.text} · ${m === lead ? "公开到主会话，可派工" : "私聊"}`}
					>
						<Avatar member={state.tone === "running" ? m : undefined} number={i + 1} size={28} />
						<span className={s.personText}>
							<span>
								<b>{label}</b>
								{m === lead && <small>编排者 · 公开</small>}
							</span>
							<em>
								{harness} · {modelName(m)}
							</em>
							{state.tone === "running" && <MiniBar />}
						</span>
						<span className={`${s.state} ${flow.state}`} data-state={state.tone}>
							{state.text}
						</span>
					</button>
				);
			})}
			{!members.length && (
				<button className={s.btn} type="button" onClick={settings}>
					配置成员
				</button>
			)}
			{current && (
				<div className={s.detail}>
					<b>{memberLabel(current, members.indexOf(current) + 1)}</b>
					<p>{modelName(current)}</p>
					{current.instruction && <p>{current.instruction}</p>}
					<p>
						{current.write ? "可写" : "只读"}
						{current.durationMs > 0 && latest.calls.has(current.id)
							? ` · ${(current.durationMs / 1000).toFixed(1)} 秒`
							: ""}
						{current.costUsd > 0 ? ` · $${current.costUsd.toFixed(4)}` : ""}
						{current.tokens ? ` · ≈ ${current.tokens} tokens` : ""}
					</p>
				</div>
			)}
			{events.length > 0 && (
				<>
					<div className={s.section}>最近动态</div>
					{events.map(({ e, question, state, digest }) => {
						const idx = members.findIndex((m) => m.id === e.memberId);
						return (
							<button
								type="button"
								key={e.id}
								className={flow.event}
								data-state={state.tone}
								data-unverified={e.unverified}
								title={digest}
								onClick={() => jump(e.id)}
							>
								<b>{memberLabel(members[idx], idx + 1)}</b>
								<span>
									{question?.memberId ? "私聊 · " : ""}
									{state.text}
								</span>
								<time>{clock.format(e.at)}</time>
								{digest && (
									<small>
										{e.kind === "plan" ? "任务" : "进展"}：{digest}
									</small>
								)}
							</button>
						);
					})}
				</>
			)}
		</aside>
	);
}
