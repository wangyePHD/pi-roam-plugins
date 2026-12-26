import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { createContext, memo, type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatEntry, RoomMember } from "./contract.ts";
import s from "./feed.module.css";
import { unresolved } from "./review-status.ts";
import { splitTurns, Workflow } from "./room-flow.tsx";
import { ActivityContext, Progress } from "./room-progress.tsx";
import { Avatar, memberLabel } from "./room-shared.tsx";

type FeedProps = {
	members: readonly RoomMember[];
	chat: readonly ChatEntry[];
	task: string;
	running: boolean;
	selected: string;
};

const paths = {
	chevron: "M9 6l6 6-6 6",
	check: "M4 12l5 5L20 6",
	terminal: "M4 6l6 6-6 6m9 0h7",
	down: "M12 4v16m-7-7 7 7 7-7",
	chat: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
};
function Icon({ name }: { name: keyof typeof paths }) {
	return (
		<svg
			aria-hidden="true"
			width="15"
			height="15"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.8"
		>
			<path d={paths[name]} />
		</svg>
	);
}

// The lead sometimes wraps its JSON in a code fence or a line of prose.
function leadReply(text: string): Record<string, unknown> | undefined {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end <= start) return;
	try {
		return JSON.parse(text.slice(start, end + 1));
	} catch {
		return;
	}
}

const clipped = "\n…（已截断）";

// Only a multi-member room can dispatch work; an unmarked roster defaults to its first member.
export function teamLead(members: readonly RoomMember[]) {
	return members.length > 1 ? (members.find((m) => m.lead) ?? members[0]) : undefined;
}

// The server promotes a sole worker's answer to a summary, clipping only the copy.
// Merge adjacent duplicates before filtering; never merge across questions or lose the full answer.
export function timeline(
	chat: readonly ChatEntry[],
	selected: string,
	working = false,
	leadView = false,
	members: readonly RoomMember[] = [],
) {
	const entries: ChatEntry[] = [];
	// Keep delegated work and worker-authored summaries in the lead's thread, not other members' DMs.
	let privateTurn = false;
	for (const entry of chat) {
		if (leadView && entry.kind === "user") privateTurn = !!entry.memberId && entry.memberId !== selected;
		if (privateTurn) continue;
		if (entry.kind !== "summary") {
			entries.push(entry);
			continue;
		}
		const final = entry.unverified ? undefined : leadReply(entry.text)?.final;
		const text = typeof final === "string" && final.trim() ? final : entry.text;
		const last = entries.at(-1);
		if (last?.kind === "member" && last.memberId === entry.memberId) {
			const full = last.text.trim().replace(/^进展摘要[:：][^\n]*\n+/u, "");
			const copy = text.trim();
			if (full === copy || (copy.endsWith(clipped) && full.startsWith(copy.slice(0, -clipped.length)))) {
				entries[entries.length - 1] = { ...last, text: full, kind: "summary", unverified: entry.unverified };
				continue;
			}
		}
		entries.push({ ...entry, text });
	}
	if (!selected || leadView) return entries;
	// Keep the public request as context. The recorded assignment is authoritative,
	// including on retries and when the same member is asked twice in a round.
	const thread: ChatEntry[] = [];
	let question: ChatEntry | undefined;
	let plan: ChatEntry | undefined;
	let shared = false;
	function dispatch(task: string | undefined, id: string) {
		if (question) thread.push(task ? { ...question, kind: "background" } : question);
		question = undefined;
		if (task)
			thread.push({
				id: `dispatch-${id}`,
				memberId: plan?.memberId ?? "",
				kind: "dispatch",
				at: plan?.at ?? 0,
				text: task,
			});
	}
	for (const entry of entries) {
		if (entry.kind === "user") {
			shared = !entry.memberId;
			question = shared ? entry : undefined;
			plan = undefined;
		}
		if (entry.kind === "plan" && shared) {
			plan = entry;
			continue;
		}
		if (entry.memberId !== selected) continue;
		if (shared && (entry.kind === "member" || entry.kind === "summary")) {
			dispatch(entry.assignment ?? plannedFor(plan, selected, members), entry.id);
			plan = undefined;
		}
		thread.push(entry);
	}
	if (working && shared && plan) dispatch(plannedFor(plan, selected, members), plan.id);
	else if (working && question) thread.push(question);
	return thread;
}

function plannedFor(plan: ChatEntry | undefined, selected: string, members: readonly RoomMember[]) {
	if (!plan) return;
	const items = leadReply(plan.text)?.assignments;
	if (!Array.isArray(items)) return;
	let roster = members.filter((m) => m.harness).map((m) => ({ id: m.id, role: m.role }));
	if (plan.roster) {
		try {
			const saved = JSON.parse(plan.roster);
			if (!Array.isArray(saved) || !saved.every((m) => typeof m?.[0] === "string" && typeof m?.[4] === "string"))
				return;
			roster = saved.map((m) => ({ id: m[0], role: m[4] }));
		} catch {
			return;
		}
	}
	const tasks = new Set<string>();
	for (const item of items) {
		if (typeof item?.task !== "string") continue;
		const token = String(item.member ?? "").trim();
		const matches = roster.filter((m) => m.id === token || m.role.trim() === token);
		const target = /^p-(?:补证与交叉核验|补做未完成项)-/.test(plan.id)
			? token
			: /^\d+$/.test(token)
				? roster[Number(token) - 1]?.id
				: matches.length === 1
					? matches[0].id
					: undefined;
		if (target === selected) tasks.add(item.task);
	}
	return [...tasks].join("\n") || undefined;
}

/** Match server.ts: member number, exact role, id, then a partial role. */
function assignee(members: readonly RoomMember[], token: string) {
	if (!token) return "成员";
	const n = Number(token);
	const member =
		(Number.isInteger(n) ? members[n - 1] : undefined) ??
		members.find((m) => m.role.trim() === token) ??
		members.find((m) => m.id === token) ??
		members.find((m) => {
			const role = m.role.trim();
			return role && (role.includes(token) || token.includes(role));
		});
	if (!member) return token;
	const number = members.indexOf(member) + 1;
	return member.role.trim() ? `${number} · ${member.role.trim()}` : memberLabel(member, number);
}

function Plan({
	id,
	members,
	number,
	text,
}: {
	id: string;
	members: readonly RoomMember[];
	number: number;
	text: string;
}) {
	const assignments = leadReply(text)?.assignments;
	const tasks = Array.isArray(assignments)
		? assignments.flatMap((item, index) => {
				if (!item || typeof item.task !== "string") return [];
				const token =
					typeof item.member === "string" || typeof item.member === "number" ? String(item.member).trim() : "";
				return [{ key: `${index}:${token}`, who: assignee(members, token), task: item.task as string }];
			})
		: null;
	return (
		<details
			data-entry={id}
			className={s.fold}
			aria-label="编排"
			open={!tasks || (tasks.length > 0 && tasks.length <= 2)}
		>
			<summary>
				<Avatar number={number} size={20} />
				<b>{memberLabel(members[number - 1], number)}</b>
				<span>编排</span>
				{tasks && <span>{tasks.length ? `${tasks.length} 项任务` : "直接处理"}</span>}
				<Icon name="chevron" />
			</summary>
			<div className={s.steps}>
				{!tasks
					? text
					: tasks.length === 0
						? "由编排者直接完成，无需分派。"
						: tasks.map(({ key, who, task }) => (
								<div key={key} className={s.step}>
									<span>{who}</span>
									<span>{task}</span>
								</div>
							))}
			</div>
		</details>
	);
}

function Question({ text, to }: { text: string; to?: string }) {
	return (
		<article className={s.question} aria-label="你">
			{to && <div>只发给 {to}</div>}
			<span dir="auto">{text}</span>
		</article>
	);
}

// Use the host's streaming Markdown renderer: no raw HTML or remote image requests.
const Body = memo(function Body({ text, writing = false }: { text: string; writing?: boolean }) {
	return (
		<div className={s.prose}>
			<Markdown text={text} writing={writing} components={imageLinks} breaks />
		</div>
	);
});

// runner.ts prefixes tool calls, shell commands and thinking in the temporary
// transcript. Keep the growing tail visible and don't mistake shell examples for calls.
const Stream = memo(function Stream({ text, lead }: { text: string; lead: boolean }) {
	const lines = text.split("\n");
	let first = -1;
	let last = -1;
	let fence = "";
	let calls = 0;
	for (const [i, line] of lines.entries()) {
		const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (marker) {
			if (!fence) fence = marker;
			else if (marker.startsWith(fence)) fence = "";
			continue;
		}
		if (fence || !/^(?:\u{1f527}|\u{1f4ad}|\$) /u.test(line)) continue;
		if (first < 0) first = i;
		last = i;
		const thinking = line.startsWith("\u{1f4ad}");
		if (!thinking) calls++;
		lines[i] = line.replace(/^\u{1f4ad} /u, "思考：").replace(/^\u{1f527} /u, "");
	}
	let tail = lines.slice(last + 1).join("\n");
	if (lead && /^\s*(?:```(?:json)?\s*)?\{\s*"(?:assignments|action|direct|answer|final)"/i.test(tail)) {
		const object = leadReply(tail);
		const answer = object?.final ?? object?.answer;
		tail = typeof answer === "string" ? answer : "";
	}
	return (
		<>
			{first > 0 && <Body text={lines.slice(0, first).join("\n")} />}
			{last >= 0 && (
				<details className={s.fold}>
					<summary>
						<Icon name="terminal" />
						<span>{calls ? `${calls} 次工具调用` : "思考过程"}</span>
						<Icon name="chevron" />
					</summary>
					<pre className={s.log}>{lines.slice(first, last + 1).join("\n")}</pre>
				</details>
			)}
			{tail.trim() && <Body text={tail} writing />}
		</>
	);
});

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });

function Answer({
	member,
	number,
	entry,
	lead,
}: {
	member?: RoomMember;
	number: number;
	entry?: ChatEntry;
	lead?: boolean;
}) {
	const name = memberLabel(member, number);
	const summary = entry?.kind === "summary";
	const partial = summary && !entry.unverified && unresolved(entry.text);
	const current = entry ? undefined : member;
	const writing = current?.status === "running";
	const failed = entry?.text.startsWith("（失败）");
	const error = failed ? entry?.text.slice("（失败）".length) : current?.error;
	const stopped = entry?.text === "（已停止）" || current?.status === "stopped";
	const text = entry ? (failed || stopped ? "" : entry.text) : current?.output;
	return (
		<article
			data-entry={entry?.id}
			className={s.answer}
			data-unverified={entry?.unverified}
			aria-label={entry?.unverified ? "未核验的汇总" : summary ? "最终汇总" : name}
		>
			<div className={s.byline}>
				<Avatar member={current} number={number} size={20} />
				<b>{name}</b>
				{entry?.unverified && <strong className={s.failure}>任务阻塞 · 未核验</strong>}
				{partial && <strong className={s.failure}>阶段结论 · 仍有未核验项</strong>}
				{summary && !partial && !entry?.unverified && (
					<span className={s.conclusion}>
						<Icon name="check" />
						最终汇总
					</span>
				)}
				{entry && <time>{clock.format(entry.at)}</time>}
				{writing && <span className={s.working}>正在处理</span>}
				{current?.status === "queued" && <span>等待分派</span>}
				{stopped && <span>已停止</span>}
				{(failed || current?.status === "failed") && <span className={s.failure}>失败</span>}
				{current && current.durationMs > 0 && <span>耗时 {(current.durationMs / 1000).toFixed(2)} 秒</span>}
			</div>
			{writing && current && <Progress id={current.id} name={name} />}
			{text && (writing ? <Stream text={text} lead={!!lead} /> : <Body text={text} />)}
			{error && <div className={s.failure}>{error}</div>}
		</article>
	);
}

/** Follow only this viewport, including layout changes from code, fonts or the composer. */
function Viewport({ children, focusId }: { children: ReactNode; focusId?: string }) {
	const viewport = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const following = useRef(true);
	const focused = useRef("");
	const [away, setAway] = useState(false);
	function sync() {
		const el = viewport.current;
		if (!el) return;
		following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 6;
		setAway(!following.current);
	}
	function jump() {
		const el = viewport.current;
		if (el) el.scrollTop = el.scrollHeight;
		following.current = true;
		setAway(false);
	}
	useLayoutEffect(() => {
		const el = viewport.current;
		if (!el) return;
		if (focusId) {
			if (focusId === focused.current) return;
			focused.current = focusId;
			const focus = el.querySelector<HTMLElement>("[data-focus-turn]");
			if (focus) {
				el.scrollTop = Math.max(
					0,
					el.scrollTop + focus.getBoundingClientRect().top - el.getBoundingClientRect().top - 15,
				);
			}
			return;
		}
		focused.current = "";
		if (following.current) el.scrollTop = el.scrollHeight;
	});
	useLayoutEffect(() => {
		const el = viewport.current;
		if (!el || !content.current || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (following.current && !focused.current) el.scrollTop = el.scrollHeight;
		});
		observer.observe(el);
		observer.observe(content.current);
		return () => observer.disconnect();
	}, []);
	return (
		<section className={s.feed} aria-label="成员会话">
			<div className={s.viewport} ref={viewport} onScroll={sync}>
				<div className={s.content} ref={content}>
					{children}
				</div>
			</div>
			{away && !focusId && (
				<button type="button" className={s.jump} aria-label="回到最新消息" title="回到最新消息" onClick={jump}>
					<Icon name="down" />
				</button>
			)}
		</section>
	);
}

// The activity rail jumps straight to data-entry, including inside a closed
// details. Keep its targets mounted, but defer older graphs and Markdown.
export const recentLimit = 8;
function FoldedTurn({
	summary,
	eager,
	live,
	render,
	direct,
}: {
	summary: ReactNode;
	eager?: boolean;
	live?: boolean;
	direct?: boolean;
	render: () => ReactNode;
}) {
	const [open, setOpen] = useState(false);
	return (
		<details
			className={direct ? s.dm : s.history}
			open={live || undefined}
			onToggle={(e) => setOpen(e.currentTarget.open)}
		>
			<summary>{summary}</summary>
			{(eager || live || open) && render()}
		</details>
	);
}

// Deliver transient member output directly to the open raw log or flat thread.
// Streaming does not change the stored chat or the workflow graph.
const Streams = createContext<ReactNode>(null);
function LiveAnswers() {
	return useContext(Streams);
}
export function RoomFeed(props: FeedProps) {
	const { members, chat, running, selected } = props;
	const lead = teamLead(members);
	const last = useMemo(() => chat.findLast((e) => e.kind === "user"), [chat]);
	const shared = !selected || (selected === lead?.id && !last?.memberId);
	const legacy = chat.length === 0;
	const current = members.filter((m) => {
		if (!shared && m.id !== selected) return false;
		if (m.status === "running") return true;
		if (m.status === "queued") return running && (legacy || !shared);
		return legacy && (m.output || m.error || m.durationMs || m.status === "stopped" || m.status === "failed");
	});
	const liveAnswers = current.map((m) => (
		<Answer key={`live-${m.id}`} member={m} number={members.indexOf(m) + 1} lead={lead === m} />
	));
	return (
		<ActivityContext.Provider
			value={
				new Map(members.flatMap((m) => (m.status === "running" && m.activity ? [[m.id, m.activity] as const] : [])))
			}
		>
			<Streams.Provider value={liveAnswers}>
				<Transcript {...props} shared={shared} hasCurrent={!!current.length} />
			</Streams.Provider>
		</ActivityContext.Provider>
	);
}

function TranscriptView({
	members,
	chat,
	running,
	selected,
	task,
	shared,
	hasCurrent,
}: FeedProps & { shared: boolean; hasCurrent: boolean }) {
	const lead = teamLead(members);
	const leadView = selected === lead?.id;
	const working = !leadView && members.some((m) => m.id === selected && m.status === "running");
	const entries = useMemo(
		() => timeline(chat, selected, working, leadView, members),
		[chat, selected, working, leadView, members],
	);
	const question = chat.length === 0 && shared && task.trim();
	function render(entry: ChatEntry) {
		const number = members.findIndex((m) => m.id === entry.memberId) + 1;
		const member = members[number - 1];
		if (entry.kind === "background")
			return (
				<details key={entry.id} className={s.background}>
					<summary>用户原话 · 共享背景</summary>
					<span>{entry.text}</span>
				</details>
			);
		if (entry.kind === "dispatch")
			return (
				<article key={entry.id} aria-label="编排者派工" className={s.dispatch}>
					<b>
						{member?.role.trim() || "编排者"} → {members.find((m) => m.id === selected)?.role.trim() || "成员"} ·
						派工
					</b>
					<div>{entry.text}</div>
				</article>
			);
		if (entry.kind === "user") {
			return (
				<Question key={entry.id} text={entry.text} to={entry.memberId ? memberLabel(member, number) : undefined} />
			);
		}
		if (entry.kind === "plan")
			return <Plan id={entry.id} key={entry.id} members={members} number={number} text={entry.text} />;
		return <Answer key={entry.id} member={member} number={number} entry={entry} />;
	}
	if (lead && (!selected || leadView) && entries[0]?.kind === "user") {
		const turns = splitTurns(entries);
		const latest = turns.findLast((t) => !t.user.memberId);
		const last = chat.findLast((e) => e.kind === "user");
		let firstRecent = turns.length;
		let remaining = recentLimit;
		while (remaining > 0 && firstRecent > 0) {
			const turn = turns[--firstRecent];
			if (!turn.user.memberId) remaining -= turn.events.length;
		}
		return (
			<Viewport key={selected} focusId={latest?.user.id}>
				{turns.map((turn, i) => {
					const { user, events } = turn;
					const live = running && last?.id === user.id;
					if (user.memberId) {
						const person = members.find((m) => m.id === user.memberId);
						return (
							<FoldedTurn
								key={user.id}
								direct
								live={live}
								summary={`只发给 ${memberLabel(person, person ? members.indexOf(person) + 1 : 0)}`}
								render={() => (
									<>
										<Question text={user.text} />
										{events.map(render)}
										{live && <LiveAnswers />}
									</>
								)}
							/>
						);
					}
					const summary = events.findLast((e) => e.kind === "summary");
					const body = () => {
						const useGraph =
							live ||
							events.some((e) => e.kind === "plan") ||
							events.filter((e) => e.kind === "member").length > 1 ||
							!!summary;
						const internal = events.filter((e) => e !== summary);
						const result = summary?.unverified
							? { ...summary, text: summary.text.split("\n\n", 1)[0].slice(0, 500) }
							: summary;
						const raw = () => (
							<>
								{internal.map(render)}
								{summary?.unverified && summary.text !== result?.text && <Body text={summary.text} />}
								{live && <LiveAnswers />}
								{!internal.length && !live && !summary?.unverified && <span>本轮没有中间记录</span>}
							</>
						);
						return (
							<>
								{render(user)}
								{useGraph ? (
									<Workflow turn={turn} members={members} lead={lead} live={live} raw={raw} />
								) : (
									internal.map(render)
								)}
								{result && render(result)}
							</>
						);
					};
					if (turn !== latest)
						return (
							<FoldedTurn
								key={user.id}
								eager={i >= firstRecent && events.length > 0}
								render={body}
								summary={
									<>
										<span>{user.text.slice(0, 90)}</span>
										<small>
											{summary?.unverified
												? "未核验"
												: summary && unresolved(summary.text)
													? "部分核验"
													: summary
														? "已交付"
														: "历史任务"}
										</small>
									</>
								}
							/>
						);
					return (
						<div key={user.id} data-focus-turn={user.id} className={s.focus}>
							{body()}
						</div>
					);
				})}
			</Viewport>
		);
	}
	return (
		<Viewport key={selected}>
			{question && <Question text={task} />}
			{entries.map(render)}
			<LiveAnswers />
			{!hasCurrent && running && shared ? (
				<span className={s.working}>正在处理</span>
			) : (
				!hasCurrent &&
				!entries.length &&
				!question && (
					<div className={s.empty}>
						<Icon name="chat" />
						{selected ? "这位成员还没有消息" : "还没有消息"}
					</div>
				)
			)}
		</Viewport>
	);
}

// Output, errors and timing reach LiveAnswers via Streams. Only the member
// fields used by the transcript itself should invalidate the history.
const Transcript = memo(
	TranscriptView,
	(a, b) =>
		a.chat === b.chat &&
		a.task === b.task &&
		a.running === b.running &&
		a.selected === b.selected &&
		a.shared === b.shared &&
		a.hasCurrent === b.hasCurrent &&
		a.members.length === b.members.length &&
		a.members.every((m, i) => {
			const next = b.members[i];
			return m.id === next.id && m.role === next.role && m.lead === next.lead && m.status === next.status;
		}),
);
