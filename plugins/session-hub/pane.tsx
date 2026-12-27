import { type SessionId, sessionOf, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ROOT_MAIN, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	PageConnection,
	useLocate,
	useMe,
	usePageSlot,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useRef, useState } from "react";
import {
	candidates,
	FANOUT,
	type Job,
	MAX_TEXT,
	plan,
	rosterScope,
	scopeValid,
	settle,
	type Target,
	upcoming,
} from "./contract.ts";
import { descriptions, Icon, Modes, Welcome } from "./controls.tsx";
import s from "./hub.module.css";
import { StopMain, useHubModel } from "./model.tsx";
import { Draft, Groups, Jobs, ModeSlot, Selected } from "./plugin.ts";
import { directory, ROSTER_LIMIT, wantsDirectory } from "./roster.ts";
import { Dispatch, Live, type Result } from "./transport.tsx";

const states = { idle: "空闲", busy: "执行中", failed: "失败", stopped: "已停止", waiting: "待处理" };
export function Pane({ session, history }: { session: SessionId; history?: () => void }) {
	const loc = useLocate({ kind: "workspace", workspace: session });
	const parent = loc.kind === "ready" ? loc.path.at(-2) : undefined;
	const project = parent?.kind === Project.name && parent.present ? parent.workspace : undefined;
	const me = useMe();
	if (loc.kind === "loading" || !me) return <p>正在获取项目…</p>;
	if (!project || me.kind !== "person")
		return <p className={s.blank}>请在项目内的会话打开总控。为避免跨项目投递，不会列出全局或不可见会话。</p>;
	return (
		<ProjectHub
			history={history}
			key={JSON.stringify([me.person, project, session])}
			project={project}
			id={session}
			person={me.person}
			name={parent?.name ?? ""}
		/>
	);
}
function ProjectHub({
	history,
	project,
	id,
	person,
	name,
}: {
	history?: () => void;
	project: WorkspaceId;
	id: SessionId;
	person: string;
	name: string;
}) {
	const h = useWorkspace(project, ["children"]);
	const network = useRegistry(PageConnection);
	if (h.kind !== "ready") return <p className={s.blank}>{h.kind === "loading" ? "读取会话…" : "项目不可访问"}</p>;
	const { rows, moreAfter } = h.held.data.children;
	const all: Target[] = [];
	for (const row of rows) {
		if (row.kind !== SessionWorkspace.name || row.presence.kind !== "present") continue;
		const summary = row.presence.summary as SessionSummary | null;
		const status = row.presence.attention === "needs-you" ? "waiting" : (summary?.run ?? "idle");
		all.push({
			id: sessionOf(row.workspace),
			private: row.presence.access?.private ?? false,
			shared: (row.presence.access?.count ?? 0) > 0,
			main: summary?.main ?? ROOT_MAIN,
			name: row.name || "未命名会话",
			status,
			reason: summary?.reason,
		});
	}
	const hub = all.find((r) => r.id === id);
	if (!hub || moreAfter)
		return <p className={s.blank}>无法确认完整项目范围，暂不派发。请检查会话是否仍在此项目中。</p>;
	return (
		<ConsoleView
			history={history}
			person={person}
			project={project}
			name={name}
			rows={all.filter((r) => r.id !== id)}
			hub={hub}
			offline={network === "waiting" || network === "connecting"}
		/>
	);
}

type Props = {
	history?: () => void;
	person: string;
	project: WorkspaceId;
	name: string;
	rows: Target[];
	hub: Target;
	offline: boolean;
};
function ConsoleView({ history, person, project, name, rows, hub, offline }: Props) {
	const part = JSON.stringify([person, project, hub.id]);
	const [feed, setFeed] = usePageSlot(Jobs, part);
	const [text, setText] = usePageSlot(Draft, part);
	const [groups, setGroups] = usePageSlot(Groups, project);
	const [selected, pick] = usePageSlot(Selected, part);
	const [mode, setMode] = usePageSlot(ModeSlot, part);
	const model = useHubModel(hub);
	const requiresModel = mode !== "direct";
	const noModel = requiresModel && !!model.problem;
	const [queue, setQueue] = useState<Job[]>([]);
	const [review, setReview] = useState<Job[]>([]);
	const [peek, setPeek] = useState<SessionId>();
	const [query, search] = useState("");
	const [group, setGroup] = useState("");
	const [notice, note] = useState("");
	const [steer, setSteer] = useState(false);
	const [finding, find] = useState(false);
	const [directoryOpen, showDirectory] = useState(false);
	const [shareOnce, setShareOnce] = useState<string>();
	const [groupOpen, openGroups] = useState(false);
	const [showAll, expand] = useState(false);
	const input = useRef<HTMLTextAreaElement>(null);
	const focusSearch = useCallback((node: HTMLInputElement | null) => {
		node?.focus();
	}, []);
	const gate = useRef(false);
	const available = [hub, ...rows];
	const busy = rows.filter((r) => r.status === "busy").length;
	const active = upcoming(queue);
	const byId = new Map(available.map((r) => [r.id, r]));
	const fingerprint = rosterScope(name, hub, rows);
	const locked = rows.filter((t) => t.private).length;
	const includePrivate = !!locked && !hub.shared && shareOnce === fingerprint;
	const validJob = (j: Job) => scopeValid(j, available);
	const maySend = (j: Job) => validJob(j) && (!j.rosterScope || j.rosterScope === fingerprint);
	const rosterQuery = text.trim() === "/sessions";

	const aliases = new Map<string, number>();
	for (const r of available) aliases.set(r.name, (aliases.get(r.name) ?? 0) + 1);
	function display(t: Target | undefined) {
		if (!t) return "已失效";
		return (aliases.get(t.name) ?? 0) > 1 ? `${t.name} · ${t.id.slice(-6)}` : t.name;
	}
	// Capture the first attempted send even if we leave the page before its acknowledgement.
	const started = useCallback(
		(job: Job, baseline: number) => {
			setFeed((prev) =>
				prev.map((j) =>
					j.key === job.key && j.attempt === job.attempt && j.baseline === undefined ? { ...j, baseline } : j,
				),
			);
		},
		[setFeed],
	);
	const done = useCallback(
		({ key, attempt, error, baseline, timeout }: Result) => {
			setQueue((prev) => {
				if (!prev.some((j) => j.key === key && (j.attempt === attempt || error === undefined))) return prev;
				// Don't launch another wave when the transport has stopped acknowledging this batch.
				if (timeout) return [];
				return prev.filter((j) => j.key !== key);
			});
			setFeed((prev) => prev.map((j) => settle(j, { key, attempt, error, baseline, timeout })));
		},
		[setFeed],
	);
	const toggle = (id: SessionId) => {
		if (mode === "self") setMode("direct");
		pick((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
		note("");
		setReview([]);
	};
	const save = () => {
		const label = group.trim();
		if (
			!label ||
			label === "全部" ||
			/[\n@:：]/.test(label) ||
			rows.some((r) => r.name === label) ||
			groups.some((g) => g.name === label)
		)
			return note("请填入不重复的组名，不含 @ 或冒号。");
		if (groups.length >= 24 || !selected.length || selected.length > FANOUT || selected.some((id) => !byId.has(id)))
			return note("每组 1–16 个有效目标，最多 24 组。");
		setGroups((old) => [...old, { name: label, ids: selected }]);
		setGroup("");
		note("已加入当前分组。");
	};
	function start(batch: Job[], retry = false) {
		if (offline || gate.current || queue.length) return;
		if (batch.some((j) => j.id === hub.id && (model.problem || j.modelKey !== model.confirmed))) {
			note(model.problem ?? "总控模型已变更，请重新预览。");
			setReview([]);
			return;
		}
		if (!batch.length || !batch.every(maySend)) {
			note("目标已变更，请重新选择。");
			setReview([]);
			return;
		}
		gate.current = true;
		queueMicrotask(() => {
			gate.current = false;
		});
		setQueue(batch);
		setShareOnce(undefined);
		showDirectory(false);
		setReview([]);
		note("");
		const keys = new Set(batch.map((j) => j.key));
		setFeed((old) => [...batch, ...old.filter((j) => !keys.has(j.key))].slice(0, 48));
		if (!retry) {
			setText("");
			if (mode !== "smart") pick([]);
			search("");
			setSteer(false);
		}
	}
	function propose() {
		if (queue.length || offline || gate.current || review.length) return;
		note("");
		if (rosterQuery) {
			showDirectory(true);
			setText("");
			note("当前项目名单来自侧栏，没有调用模型。");
			return;
		}
		if (text.trim() === "/status") {
			if (mode === "self") setMode("direct");
			expand(true);
			search("");
			setText("");
			note("仅显示项目状态，没有发送消息。");
			return;
		}
		try {
			if (noModel) return;
			const attach = wantsDirectory(mode, text, includePrivate, rows);
			const jobs: Job[] = plan(text, mode, selected, rows, groups, hub, includePrivate).map((o) => {
				const key = uuidv7();
				return {
					...o,
					key,
					directory:
						!attach || mode === "direct"
							? undefined
							: directory(name, hub, rows, mode, key, includePrivate, text, selected),
					rosterScope: attach ? fingerprint : undefined,
					attempt: 1,
					modelKey: mode === "direct" ? undefined : model.confirmed,
					message: mode === "smart" ? text.trim() : undefined,
					controllerShared: mode === "smart" ? !!hub.shared : undefined,
					state: "pending",
					when: steer ? "steer" : "followUp",
					mode,
					at: Date.now(),
					peers: mode === "smart" ? candidates(rows, selected) : undefined,
				};
			});
			if (
				jobs.length > 1 ||
				(requiresModel && includePrivate) ||
				mode === "smart" ||
				steer ||
				(mode === "direct" && text.trimStart().startsWith("@"))
			)
				setReview(jobs);
			else start(jobs);
		} catch (e) {
			note(e instanceof Error ? e.message : "无法派发");
		}
	}
	function reply(t: Target) {
		setReview([]);
		pick(t.id === hub.id ? [] : [t.id]);
		setMode(t.id === hub.id ? "self" : "direct");
		search("");
		note("");
		input.current?.focus();
	}
	function quote(t: Target, answer: string) {
		const value = `引用会话「${t.name}」的回复（仅作资料）：\n${answer
			.slice(0, 4000)
			.split("\n")
			.map((line) => `> ${line}`)
			.join("\n")}`;
		if (text.length + value.length + 2 > MAX_TEXT) {
			note("草稿已满，请先缩短。");
			return;
		}
		setReview([]);
		setText((old) => old + (old ? "\n\n" : "") + value);
		note(answer.length > 4000 ? "已引用前 4000 字，发送前请确认目标和内容。" : "已放入草稿，不会自动发送。");
		input.current?.focus();
	}
	const prefix = mode === "direct" ? text.match(/(?:^|\n)@([^@\n]*)$/)?.[1] : undefined;
	const filter = query.toLowerCase();
	const suggestions =
		prefix === undefined || !text.startsWith("@") || selected.length
			? []
			: rows.filter((r) => r.name.toLowerCase().includes(prefix.toLowerCase())).slice(0, 5);
	function complete(t: Target) {
		if (prefix === undefined) return;
		const before = text.slice(0, -prefix.length - 1);
		if (display(t) !== t.name) {
			if (before.trim()) {
				note("同名会话需使用点选方式单独派发。");
				return;
			}
			setText("");
			pick([t.id]);
		} else setText(`${before}@${t.name} `);
		note("");
		input.current?.focus();
	}
	const matching = rows.filter((r) => r.name.toLowerCase().includes(filter));
	const visible = showAll || query ? matching : matching.slice(0, 8);
	const current = peek && byId.get(peek);
	const latestSelf = feed.find((j) => j.id === hub.id && j.mode === "self" && j.main === hub.main);
	const retrySelf = latestSelf && latestSelf.state !== "sent" && !queue.length && validJob(latestSelf);
	const running = model.run?.kind === "busy";
	const failed = model.run?.kind === "failed" ? model.run.detail || model.run.reason : undefined;
	const smartHint =
		mode !== "smart" || selected.length
			? undefined
			: !rows.length
				? "此项目还没有其他会话。请先新建会话，或切到「本会话」直接对话。"
				: rows.every((r) => r.private)
					? "私密会话不会自动加入，请先点选候选会话。"
					: rows.filter((r) => !r.private).length > FANOUT
						? "可选会话较多，请点选最多 16 个候选。"
						: undefined;
	const blockSubmit =
		offline ||
		queue.length > 0 ||
		!text.trim() ||
		((noModel || !!smartHint) && text.trim() !== "/status" && !rosterQuery);

	const watching = new Set(
		feed
			.filter((j) => j.state === "sent" && validJob(j))
			.slice(0, 4)
			.map((j) => j.key),
	);
	return (
		<div data-session-hub="" className={s.root}>
			{active.map((j) => (
				<Dispatch
					key={j.key}
					job={j}
					allowed={maySend(j) && (j.id !== hub.id || (!model.problem && j.modelKey === model.confirmed))}
					offline={offline}
					started={started}
					done={done}
				/>
			))}
			<header className={s.head}>
				<span className={s.brandmark}>
					<Icon kind="hub" size={19} />
				</span>
				<span className={s.projectName} title={name}>
					{name}
				</span>
				<Icon kind="right" size={14} />
				<h2 className={s.title} title={hub.name}>
					{hub.name.replace(/^🎯\s*/u, "") || "总控"}
				</h2>
				{history && (
					<button
						className={s.history}
						onClick={history}
						data-hub-history=""
						type="button"
						aria-label="查看原对话"
						title="查看原对话"
					>
						<Icon kind="history" />
						<span>查看原对话</span>
					</button>
				)}
				<div className={s.modelStrip}>{model.picker}</div>
			</header>
			{(requiresModel || directoryOpen) && (
				<section className={s.directory} data-hub-directory="">
					<div className={s.directoryHead}>
						<button
							type="button"
							data-project-roster=""
							aria-expanded={directoryOpen}
							className={s.indexButton}
							onClick={() => showDirectory(!directoryOpen)}
						>
							<Icon kind="group" size={15} />
							项目会话 · {rows.length}
							<Icon kind="right" size={12} />
						</button>
						<span className={s.directoryNames}>
							{rows
								.slice(0, 4)
								.map((t) => display(t) + (t.private ? " 🔒" : ""))
								.join("、")}
							{rows.length > 4 ? "…" : ""}
						</span>
						{!!locked && requiresModel && !hub.shared && (
							<button
								type="button"
								disabled={!!review.length}
								className={s.link}
								data-roster-privacy=""
								onClick={() => {
									showDirectory(true);
									setShareOnce(includePrivate ? undefined : fingerprint);
								}}
							>
								{includePrivate ? "取消附带私密名称" : "本次附带私密名称"}
							</button>
						)}
					</div>
					{directoryOpen && (
						<div data-roster-details="" className={s.directoryBody}>
							<p>
								{name} · 除总控外，你可见 {rows.length} 个会话。
								{!requiresModel
									? "直接派发不附带名单。"
									: hub.shared
										? "此总控已直接共享。名单只提供数量，不附带其他会话名称。"
										: includePrivate
											? "本次会附带私密名称和状态，发送前须确认；历史记录不会自动清除。"
											: "涉及项目会话或智能委派时才附带名单；私密会话仅计数。"}
								{rows.length > ROSTER_LIMIT && requiresModel
									? "最多附带 40 个名称，优先包含你提及的会话。"
									: ""}
							</p>
							{rows.map((t) => (
								<div className={s.rosterItem} key={t.id}>
									<b>{display(t)}</b>
									<span>
										{t.private ? "私密 · " : ""}
										{states[t.status]}
									</span>
								</div>
							))}
							<p>这是发送时的名单，不包含聊天记录，也不授予读取或联系权限。</p>
						</div>
					)}
				</section>
			)}
			{model.error && (
				<div className={s.error} role="alert">
					{model.error}
				</div>
			)}
			{requiresModel && model.problem && (
				<div className={s.issue} data-hub-issue="" aria-live="polite">
					{model.problem}
				</div>
			)}
			{smartHint && !model.problem && <div className={s.issue}>{smartHint}</div>}
			{mode === "self" ? (
				<div className={s.conversation} data-hub-conversation="">
					<Transcript session={hub.id} conversation={hub.main} />
				</div>
			) : (
				<div className={s.scroller}>
					<div className={s.content}>
						{offline && <div className={s.error}>主机离线 · 等待重连，禁止新派发</div>}
						<div className={s.toolbar}>
							<h3>
								项目会话 <span>{rows.length}</span>
							</h3>
							{busy > 0 && (
								<span className={s.running}>
									<i /> {busy} 运行中
								</span>
							)}
							<div className={s.spacer} />
							{rows.length > 8 && (
								<button type="button" className={s.muted} onClick={() => expand(!showAll)}>
									{showAll ? "收起" : "全部状态"}
								</button>
							)}
							<button
								className={s.tool}
								type="button"
								aria-label="搜索项目会话"
								title="搜索项目会话"
								aria-expanded={finding}
								onClick={() => {
									if (finding) search("");
									find(!finding);
								}}
							>
								<Icon kind={finding ? "close" : "search"} />
							</button>
							<button
								type="button"
								className={s.tool}
								aria-label="固定分组"
								title="固定分组"
								aria-expanded={groupOpen}
								onClick={() => openGroups(!groupOpen)}
							>
								<Icon kind="group" />
								分组{groups.length > 0 ? ` · ${groups.length}` : ""}
							</button>
						</div>
						{finding && (
							<input
								className={s.search}
								type="search"
								ref={focusSearch}
								aria-label="按名称查找会话"
								placeholder="搜索项目会话"
								value={query}
								onChange={(e) => search(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Escape") {
										search("");
										find(false);
									}
								}}
							/>
						)}
						<div className={s.roster}>
							{!rows.length ? null : !visible.length ? (
								<p className={s.small}>未匹配。可直接用行首 @完整名称 空格 任务。</p>
							) : null}
							{visible.map((t) => (
								<div key={t.id} className={s.row} data-hub-row="" data-picked={selected.includes(t.id)}>
									<button
										className={s.person}
										type="button"
										aria-pressed={selected.includes(t.id)}
										title={`${t.name} · ${t.id}`}
										onClick={() => {
											if (prefix !== undefined && suggestions.includes(t)) complete(t);
											else toggle(t.id);
										}}
									>
										<span
											className={s.avatar}
											data-color={(t.name.codePointAt(0) ?? 0) % 5}
											aria-hidden="true"
										>
											{selected.includes(t.id) ? (
												<Icon kind="check" size={18} />
											) : (
												Array.from(t.name.trim())[0]
											)}
										</span>
										<span className={s.name}>{display(t)}</span>
										<span className={s.state} data-state={t.status}>
											<i />
											{states[t.status]}
										</span>
									</button>
									<button
										type="button"
										className={s.more}
										aria-label={`查看 ${t.name} 的最新回复`}
										aria-expanded={peek === t.id}
										onClick={() => setPeek(peek === t.id ? undefined : t.id)}
									>
										<Icon kind="dots" />
									</button>
								</div>
							))}
						</div>
						{current && (
							<section className={s.card}>
								<div className={s.line}>
									<strong className={s.grow}>{current.name}</strong>
									<button type="button" className={s.link} onClick={() => reply(current)}>
										回复
									</button>
									<button type="button" className={s.link} onClick={() => setPeek(undefined)}>
										关闭
									</button>
								</div>
								<Live
									key={current.id + current.main}
									target={current}
									person={person}
									quote={(a) => quote(current, a)}
								/>
							</section>
						)}
						{groupOpen && (
							<section className={s.groups} aria-label="固定分组">
								{groups.map((g) => (
									<div className={s.line} key={g.name}>
										<button
											type="button"
											className={s.link}
											onClick={() => {
												pick(g.ids.filter((id) => id !== hub.id));
												note(g.ids.includes(hub.id) ? "分组包含本会话，已从接收方中排除。" : "");
												setMode("direct");
												setReview([]);
												search("");
											}}
										>
											@{g.name} · {g.ids.length}
										</button>
										<button
											type="button"
											className={s.muted}
											onClick={() => {
												setGroups(groups.filter((v) => v.name !== g.name));
												setReview([]);
											}}
										>
											删除分组
										</button>
									</div>
								))}
								<div className={s.line}>
									<input
										className={s.search}
										maxLength={32}
										aria-label="分组名"
										placeholder="选中会话后输入组名"
										value={group}
										onChange={(e) => setGroup(e.target.value)}
									/>
									<button type="button" className={s.link} onClick={save}>
										保存分组
									</button>
								</div>
							</section>
						)}
						{feed.length > 0 ? (
							<div className={s.feedTitle}>
								<span>派发记录</span>
								<span className={s.small}>本页</span>
								<div className={s.spacer} />
								{!queue.length && (
									<button className={s.muted} type="button" onClick={() => setFeed([])}>
										清空记录
									</button>
								)}
							</div>
						) : (
							!current && (
								<Welcome
									mode={mode}
									n={selected.length}
									available={rows.length}
									ready={!text && !review.length}
									fill={(value) => {
										setText(value);
										note("");
										input.current?.focus();
									}}
								/>
							)
						)}
						{feed.map((job) => {
							const t = byId.get(job.id);
							if (!t || job.main !== t.main)
								return (
									<div className={s.card} key={job.key}>
										会话已移出或主对话已变更，记录已隐藏。
									</div>
								);
							const pending = queue.some((q) => q.key === job.key);
							return (
								<Card
									key={job.key}
									job={job}
									target={{ ...t, name: display(t) }}
									person={person}
									pending={pending}
									watch={watching.has(job.key)}
									retry={
										!offline && !review.length && !queue.length && maySend(job)
											? () =>
													start(
														[{ ...job, attempt: job.attempt + 1, state: "pending", failure: undefined }],
														true,
													)
											: undefined
									}
									reply={() => reply(t)}
									quote={(a) => quote(t, a)}
								/>
							);
						})}
					</div>
				</div>
			)}
			<div className={s.footer}>
				{offline && mode === "self" && <div className={s.error}>主机离线，暂时无法发送。</div>}
				{requiresModel && running && (
					<div className={s.progress} aria-live="polite">
						<span className={s.running}>
							<i />
							{model.model?.model} · 正在处理
						</span>
						<StopMain key={hub.main} hub={hub} />
					</div>
				)}
				{requiresModel && !model.problem && failed && (
					<div className={s.issue} role="alert">
						总控运行失败：{failed.slice(0, 280)}
					</div>
				)}
				{mode === "self" && retrySelf && (
					<div className={s.issue} role="alert">
						{latestSelf.failure || "上次发送未确认，请先核对对话内容。"}
						<button className={s.link} type="button" onClick={() => setText(latestSelf.body)} disabled={!!text}>
							恢复原文
						</button>
						{latestSelf.modelKey === model.confirmed && maySend(latestSelf) && (
							<button
								className={s.link}
								type="button"
								disabled={offline || noModel}
								onClick={() =>
									start(
										[
											{
												...latestSelf,
												attempt: latestSelf.attempt + 1,
												state: "pending",
												failure: undefined,
											},
										],
										true,
									)
								}
							>
								重试
							</button>
						)}
					</div>
				)}
				<div className={s.composeBox}>
					{notice && (
						<div aria-live="polite" className={s.note}>
							{notice}
						</div>
					)}
					{review.length ? (
						<div className={s.confirm} data-hub-review="">
							<strong>
								{review[0].mode === "self"
									? "确认发送给总控？"
									: review[0].mode === "smart"
										? "确认调用总控模型？"
										: `确认派发 · ${review.length} 个会话`}
							</strong>
							{review[0].mode === "smart" && (
								<p>
									下方的候选信息、ID 和任务会写入本会话，其他有权查看的人也能看到。允许总控通过原生 Agent
									通信委派。候选范围是提示词约束，不替代项目权限；总控和被调度的会话均可能消耗 Token。
								</p>
							)}
							{maySend(review[0]) && review[0].directory?.items.some((i) => i.locked) && (
								<p data-hub-privacy-warning="" role="alert">
									本次将把私密会话名称和状态写入总控对话，其他有权查看总控的人也能看到：
									{review[0].directory.items
										.filter((i) => i.locked)
										.map((i) => i.title)
										.join("、")}
									。已发送的名称会保留在对话历史里。
								</p>
							)}
							{!review.every(maySend) ? (
								<p role="alert">项目名单或状态已变更，请重新预览。</p>
							) : (
								review.map((j) => (
									<div className={s.preview} key={j.key}>
										<b>
											@{display(byId.get(j.id))} · {j.when === "steer" ? "插话" : "排队"}
										</b>
										<div className={s.text}>{j.message ?? j.body}</div>
										{j.mode === "smart" && (
											<>
												<p>
													总控模型：{model.model?.model} · 候选：
													{j.peers
														?.map((t, i) =>
															hub.shared || (t.private && !includePrivate)
																? `候选${i + 1}：${display(t)}`
																: display(t),
														)
														.join("、")}
												</p>
												<details className={s.smartDetails}>
													<summary>查看完整指令</summary>
													<div className={s.text}>{j.body}</div>
												</details>
											</>
										)}
									</div>
								))
							)}
							<div className={s.line}>
								<button
									type="button"
									className={s.muted}
									onClick={() => {
										setReview([]);
										setShareOnce(undefined);
									}}
								>
									返回编辑
								</button>
								<button
									type="button"
									className={s.primary}
									data-hub-confirm=""
									disabled={offline || noModel}
									onClick={() => start(review)}
								>
									确认发送
								</button>
							</div>
						</div>
					) : (
						<>
							{selected.length > 0 && (
								<div className={s.chips}>
									{selected.map((id) => (
										<button type="button" className={s.chip} key={id} onClick={() => toggle(id)}>
											@{display(byId.get(id))} <Icon kind="close" size={12} />
										</button>
									))}
									<button className={s.link} type="button" onClick={() => pick([])}>
										清空
									</button>
								</div>
							)}
							{suggestions.length > 0 && (
								<div className={s.suggest} data-hub-suggestions="">
									{suggestions.map((t) => (
										<button type="button" key={t.id} className={s.link} onClick={() => complete(t)}>
											@{display(t)}
										</button>
									))}
								</div>
							)}
							<textarea
								ref={input}
								className={s.composer}
								value={text}
								aria-label="总控消息"
								aria-keyshortcuts={
									mode !== "direct" ? "Enter Meta+Enter Control+Enter" : "Meta+Enter Control+Enter"
								}
								data-hub-input=""
								rows={2}
								maxLength={MAX_TEXT}
								placeholder={
									mode === "smart"
										? "描述目标，让总控安排分工…"
										: mode === "self"
											? "给本会话发送消息…"
											: selected.length
												? "给选中的会话发送任务…"
												: "输入任务，使用 @ 指定会话…"
								}
								onChange={(e) => {
									setText(e.target.value);
									note("");
								}}
								onKeyDown={(e) => {
									if (
										e.key === "Enter" &&
										!e.nativeEvent.isComposing &&
										e.nativeEvent.keyCode !== 229 &&
										!e.shiftKey &&
										(e.metaKey ||
											e.ctrlKey ||
											(mode !== "direct" && !e.altKey && window.matchMedia("(pointer:fine)").matches))
									) {
										e.preventDefault();
										propose();
									}
								}}
							/>
							<div className={s.actions}>
								<Modes
									mode={mode}
									choose={(k) => {
										setMode(k);
										setShareOnce(undefined);
										showDirectory(false);
										note("");
										if (k === "self") pick([]);
									}}
								/>
								<div className={s.spacer} />
								<button
									type="button"
									className={s.timing}
									aria-label={steer ? "插话" : "排队"}
									title={steer ? "在目标会话下一步插入消息" : "等待目标会话当前任务结束再发送"}
									aria-pressed={steer}
									onClick={() => setSteer(!steer)}
								>
									<Icon kind={steer ? "steer" : "queue"} size={15} />
									<span>{steer ? "插话" : "排队"}</span>
								</button>
								<button
									type="button"
									data-hub-send=""
									aria-label={queue.length ? "派发中" : mode === "smart" ? "预览" : "发送"}
									className={s.send}
									disabled={blockSubmit}
									onClick={propose}
									title={
										mode === "self"
											? "发送 · Enter，换行 · Shift+Enter"
											: mode === "smart"
												? "预览总控任务"
												: "发送 · ⌘/Ctrl+Enter"
									}
								>
									{queue.length ? (
										queue.length
									) : mode === "smart" ? (
										<>
											<span>预览</span>
											<Icon kind="right" size={15} />
										</>
									) : (
										<Icon kind="arrow" size={19} />
									)}
								</button>
							</div>
						</>
					)}
				</div>
				{!review.length && <div className={s.hint}>{descriptions[mode]}</div>}
			</div>
		</div>
	);
}
function Card({
	job,
	target,
	person,
	watch,
	pending,
	retry,
	reply,
	quote,
}: {
	job: Job;
	target: Target;
	person: string;
	watch: boolean;
	pending: boolean;
	retry?: () => void;
	reply: () => void;
	quote: (text: string) => void;
}) {
	const [open, setOpen] = useState<boolean | undefined>();
	const shown = open ?? watch;
	const message = job.message ?? job.body;
	return (
		<section className={s.card} data-hub-card="" data-state={job.state}>
			<div className={s.line}>
				<button type="button" className={s.fold} aria-expanded={shown} onClick={() => setOpen(!shown)}>
					<Icon kind="right" size={15} />@{target.name}
				</button>
				<span className={s.small}>
					{new Date(job.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ·{" "}
					{pending
						? "派发中"
						: job.state === "sent"
							? `已送达 · ${states[target.status]}`
							: job.state === "failed"
								? "派发失败"
								: job.state === "pending" && job.baseline === undefined
									? "未派发"
									: "未确认"}
				</span>
				<button type="button" className={s.link} onClick={reply}>
					回复
				</button>
			</div>
			<div className={s.task}>{shown ? message : message.slice(0, 90) + (message.length > 90 ? "…" : "")}</div>
			{job.failure && <div className={s.error}>{job.failure}</div>}
			{job.state !== "sent" && !pending && retry && (
				<button className={s.link} type="button" onClick={retry}>
					用原请求重试
				</button>
			)}
			{shown && job.state === "sent" && <Live target={target} job={job} person={person} quote={quote} />}
		</section>
	);
}
