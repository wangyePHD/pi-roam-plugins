import { ErrorLine, type ThingViewProps, useAction, useLocate } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { RoomKind, RoomMember } from "./contract.ts";
import { HARNESS_INFO } from "./models.ts";
import styles from "./room.module.css";
import { RoomComposer } from "./room-composer.tsx";
import { RoomFeed } from "./room-feed.tsx";
import { RoomFolder } from "./room-folder.tsx";
import { Icon, Roster, statusText } from "./room-roster.tsx";
import { RoomSettings } from "./room-settings.tsx";
import { Avatar, memberLabel } from "./room-shared.tsx";
import { RoomUsage } from "./room-usage.tsx";

export const ROOM_READ = ["task", "cwd", "members", "status", "chat"] as const;
type ViewProps = ThingViewProps<typeof RoomKind, typeof ROOM_READ>;
export type RoomScreenProps = Omit<ViewProps, "route"> & { readonly route?: ViewProps["route"] };
type Patch = { task?: string; cwd?: string; members?: RoomMember[] };

export function RoomScreen({ held, workspace, thing }: RoomScreenProps) {
	const location = useLocate({ kind: "thing", workspace, thing });
	const name = location.kind === "ready" ? location.row.name : "协作室";
	return <Editor workspace={workspace} key={thing} held={held} name={name} />;
}

function Editor({
	held,
	name,
	workspace,
}: {
	workspace: RoomScreenProps["workspace"];
	held: RoomScreenProps["held"];
	name: string;
}) {
	const write = held.can.write;
	const save = useAction(held);
	const run = useAction(held);
	const stop = useAction(held);
	const send = useAction(held);
	const running = held.data.status === "running";
	const disabled = !write || running || run.pending || send.pending;
	// Keep typing responsive on slow links. Only one configure is in flight; intermediate
	// keystrokes are folded into the next patch, never applied out of order.
	const [draft, setDraft] = useState<Patch>({});
	const [picking, setPicking] = useState(false);
	const [settings, setSettings] = useState(false);
	const [selected, setSelected] = useState("");
	const [continued, setContinued] = useState<string>();
	const [showRoster, setShowRoster] = useState<boolean>();
	const [narrow, setNarrow] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const closeRef = useRef<HTMLButtonElement>(null);
	const composingTask = useRef(false);
	const chat = held.data.chat ?? [];
	// Private exchanges don't supersede the last public result. A new public request does.
	const latest = chat.findLast((e) => e.kind === "summary" || (e.kind === "user" && !e.memberId));
	const blocked = latest?.kind === "summary" && latest.unverified ? latest : undefined;
	const state = blocked && !running ? "unverified" : held.data.status;
	const session =
		running ||
		chat.length > 0 ||
		held.data.members.some((m) => m.status === "running" || m.output || m.error || m.durationMs);
	const opened = showRoster ?? (!narrow && !!session);
	useEffect(() => {
		if (!root.current || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 850));
		ro.observe(root.current);
		return () => ro.disconnect();
	}, []);
	useEffect(() => {
		if (!settings) return;
		const prev = document.activeElement;
		closeRef.current?.focus();
		return () => {
			if (prev instanceof HTMLElement) prev.focus();
		};
	}, [settings]);
	useEffect(() => {
		if (running) setSettings(false);
		if (disabled) setPicking(false);
	}, [running, disabled]);
	const next = useRef<Patch | null>(null);
	const saving = useRef(false);
	// Start, send and verification share one room. Reject overlapping events even
	// within a single render, before the action's pending state disables the UI.
	const dispatching = useRef(false);
	function change(patch: Patch) {
		if (!write || disabled || dispatching.current) return;
		setDraft((previous) => ({ ...previous, ...patch }));
		next.current = { ...next.current, ...patch };
		if (saving.current) return;
		saving.current = true;
		void save.overlap(async (ctx) => {
			try {
				while (next.current) {
					const update = next.current;
					next.current = null;
					try {
						await write.configure(update, ctx);
					} catch (error) {
						// Keep just the unsaved fields. Newer keystrokes win over the failed patch.
						next.current = { ...update, ...(next.current ?? {}) };
						throw error;
					}
				}
			} finally {
				saving.current = false;
				setDraft(next.current ?? {});
			}
		});
	}
	const { task, cwd, members } = disabled ? held.data : { ...held.data, ...draft };
	const missing = !task.trim()
		? "请填写共同任务"
		: !cwd.trim()
			? "请填写工作目录"
			: !members.some((m) => m.harness)
				? "请添加成员"
				: undefined;
	function add() {
		const member: RoomMember = {
			id: crypto.randomUUID(),
			harness: HARNESS_INFO[0].id,
			model: "",
			role: "",
			instruction: "",
			write: false,
			// The first member leads by default (the room always has someone to orchestrate); still changeable.
			lead: members.length === 0,
			status: "queued",
			output: "",
			error: "",
			durationMs: 0,
			costUsd: 0,
			tokens: 0,
		};
		change({ members: [...members, member] });
	}
	const totalTokens = members.reduce((sum, m) => sum + (m.tokens || 0), 0);
	const ready = members.filter((m) => m.harness);
	const active = ready.find((m) => m.id === selected);
	const target = active?.id ?? "";
	const select = (id: string) => {
		setSelected(id);
		if (narrow) setShowRoster(false);
	};
	useEffect(() => {
		const node = root.current;
		if (!node) return;
		function onEscape(e: KeyboardEvent) {
			if (
				!(e.target instanceof Node) ||
				!root.current?.contains(e.target) ||
				e.key !== "Escape" ||
				e.defaultPrevented ||
				e.isComposing ||
				e.keyCode === 229 ||
				composingTask.current ||
				e.repeat
			)
				return;
			if (picking) setPicking(false);
			else if (settings) setSettings(false);
			else if (narrow && opened) setShowRoster(false);
			else if (target) setSelected("");
			else return;
			e.stopPropagation();
		}
		document.addEventListener("keydown", onEscape);
		return () => document.removeEventListener("keydown", onEscape);
	}, [picking, settings, narrow, opened, target]);
	const savingNow = save.pending || Object.keys(draft).length > 0;
	const retry = write && save.error && savingNow && !save.pending && (
		<button type="button" className={styles.btn} disabled={disabled} onClick={() => change({})}>
			重试保存
		</button>
	);
	async function sendMessage(message: string, memberId: string) {
		if (!write || disabled || dispatching.current || !ready.length) return false;
		if (saving.current || savingNow || !cwd.trim()) {
			setSettings(true);
			return false;
		}
		const args = memberId ? { message, memberId, privateOnly: true } : { message, memberId };
		dispatching.current = true;
		const result = await send.run((ctx) => write.followUp(args, ctx));
		dispatching.current = false;
		if (result.kind !== "done") return false;
		if (!memberId) setSelected((current) => (current === selected ? "" : current));
		return true;
	}
	async function start() {
		if (!write || disabled || dispatching.current || saving.current || savingNow || missing) return;
		dispatching.current = true;
		const result = await run.run((ctx) => write.start(ctx));
		dispatching.current = false;
		if (result.kind === "done") setSelected((current) => (current === selected ? "" : current));
	}
	const launch = write && !running && (
		<button
			type="button"
			className={`${styles.btn} ${styles.launch}`}
			disabled={disabled || savingNow || !!missing}
			title={missing ?? "开始协作"}
			onClick={start}
		>
			开始
			<Icon name="send" />
		</button>
	);
	const input = (
		<textarea
			className={styles.input}
			rows={4}
			aria-label="共同任务"
			disabled={disabled}
			value={task}
			placeholder="描述任务、目标或需要解决的问题…"
			onChange={(e) => change({ task: e.currentTarget.value })}
			onCompositionStart={() => {
				composingTask.current = true;
			}}
			onCompositionEnd={() => {
				composingTask.current = false;
			}}
			onBlur={() => {
				composingTask.current = false;
			}}
			onKeyDown={(e) => {
				if (composingTask.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
					e.preventDefault();
					if (!e.repeat) void start();
				}
			}}
		/>
	);
	return (
		<div ref={root} className={styles.screen} data-agent-room="">
			<div className={styles.stack} inert={settings || picking}>
				<header className={styles.header}>
					{active ? (
						<button className={styles.btn} type="button" onClick={() => select("")} aria-label="返回主会话">
							<Icon name="back" />
						</button>
					) : (
						<Icon name="team" />
					)}
					<h2>{name}</h2>
					{active && <span className={styles.crumb}>/ {memberLabel(active, ready.indexOf(active) + 1)}</span>}
					{session && (
						<span className={styles.state} data-state={state}>
							{statusText[state]}
						</span>
					)}
					<span className={styles.space} />
					{!write ? (
						<span>仅查看</span>
					) : retry ? (
						!settings && retry
					) : savingNow ? (
						<span>保存中…</span>
					) : (
						<RoomUsage chat={chat} total={totalTokens} />
					)}
					{write && running && (
						<button
							type="button"
							className={`${styles.btn} ${styles.stop}`}
							disabled={stop.pending}
							onClick={() => stop.run((ctx) => write.stop(ctx))}
						>
							<Icon name="stop" />
							停止
						</button>
					)}
					<button
						className={styles.btn}
						type="button"
						title="设置"
						aria-label="设置"
						onClick={() => setSettings(true)}
					>
						<Icon name="settings" />
					</button>
					<button
						className={styles.btn}
						type="button"
						title="协作动态"
						aria-label="协作动态"
						aria-expanded={opened}
						onClick={() => setShowRoster(!opened)}
					>
						<Icon name="panel" />
					</button>
				</header>
				<ErrorLine text={running ? stop.error : (save.error ?? run.error ?? send.error)} />
				<div className={styles.body}>
					<div className={styles.main} inert={narrow && opened}>
						{session ? (
							<>
								{blocked && (
									<div className={styles.blocked}>
										<output>
											<strong>主会话任务受阻，结果未核验</strong>
										</output>
										{write && ready.length > 0 && (
											<button
												type="button"
												className={styles.btn}
												title="在主会话自动编排，继续核验上一轮未完成的任务"
												disabled={disabled || savingNow || continued === blocked.id}
												onClick={async () => {
													if (await sendMessage("继续核验上一轮未完成的任务", ""))
														setContinued(blocked.id);
												}}
											>
												继续核验
											</button>
										)}
									</div>
								)}
								<RoomFeed members={ready} task={task} chat={chat} running={running} selected={target} />
								{write && !ready.length && (
									<button type="button" className={styles.btn} onClick={() => setSettings(true)}>
										配置协作成员
									</button>
								)}
							</>
						) : (
							<div className={styles.welcome}>
								<div className={styles.intro}>
									<div className={styles.avatars}>
										{(ready.length ? ready.slice(0, 5) : [undefined, undefined, undefined]).map((m, i) => (
											<Avatar key={m?.id ?? `sample-${i + 1}`} member={m} number={i + 1} size={36} />
										))}
									</div>
									<h1>这次，一起做什么？</h1>
									<div className={styles.prompt}>
										{input}
										<div className={styles.bar}>
											<button
												type="button"
												className={styles.btn}
												disabled={disabled}
												onClick={() => setPicking(true)}
												aria-label="选择工作目录"
												title={cwd || "工作目录"}
											>
												<Icon name="folder" />
												<span>
													{cwd.trim() ? cwd.split("/").filter(Boolean).pop() || "/" : "选择工作目录"}
												</span>
											</button>
											<span className={styles.space} />
											{launch}
										</div>
									</div>
									<div className={styles.tools}>
										{ready.length > 0 && (
											<button type="button" className={styles.btn} onClick={() => setSettings(true)}>
												<Icon name="team" />
												{ready.length} 位成员
											</button>
										)}
										{write && (
											<button
												type="button"
												className={styles.btn}
												disabled={disabled}
												aria-label={settings ? "新增成员" : "+ 添加成员"}
												onClick={() => {
													add();
													setSettings(true);
												}}
											>
												<Icon name="add" />
												添加成员
											</button>
										)}
										{missing && task.trim() && <span>{missing}</span>}
									</div>
								</div>
							</div>
						)}
						{/* Keep room-local drafts through temporary read-only or empty-roster states. */}
						<RoomComposer
							members={session && write ? ready : []}
							running={disabled}
							selected={target}
							onSelect={select}
							send={sendMessage}
						/>
					</div>
					{opened && (
						<>
							{narrow && (
								<button
									type="button"
									className={styles.scrim}
									aria-label="关闭动态"
									onClick={() => setShowRoster(false)}
								/>
							)}
							<Roster
								jump={(id) => {
									const targetEl = Array.from(
										root.current?.querySelectorAll<HTMLElement>("[data-entry]") ?? [],
									).find((el) => el.dataset.entry === id);
									if (!targetEl) return;
									if (narrow) setShowRoster(false);
									const parent = targetEl.closest("details");
									if (parent) parent.open = true;
									targetEl.scrollIntoView?.({ block: "start", behavior: "instant" });
									targetEl.animate?.(
										[{ backgroundColor: "var(--ar-hover)" }, { backgroundColor: "transparent" }],
										{ duration: 1400 },
									);
								}}
								members={ready}
								selected={target}
								select={session ? select : () => setSettings(true)}
								chat={chat}
								running={running}
								settings={() => setSettings(true)}
								close={() => setShowRoster(false)}
							/>
						</>
					)}
				</div>
			</div>
			{picking && (
				<>
					<button
						type="button"
						tabIndex={-1}
						className={styles.scrim}
						aria-label="关闭目录面板"
						onClick={() => setPicking(false)}
					/>
					<RoomFolder
						workspace={workspace}
						cwd={cwd}
						close={() => setPicking(false)}
						pick={(path) => {
							change({ cwd: path });
							setPicking(false);
						}}
					/>
				</>
			)}
			{settings && (
				<div hidden={picking}>
					<button
						type="button"
						tabIndex={-1}
						className={styles.scrim}
						aria-label="关闭设置面板"
						onClick={() => setSettings(false)}
					/>
					<div className={styles.drawer} role="dialog" aria-modal="true" aria-label="协作设置">
						<div className={styles.drawerHead}>
							协作设置
							<span className={styles.space} />
							<small>
								{retry || (savingNow ? "保存中…" : !write ? "仅查看" : running ? "运行时不可编辑" : "自动保存")}
							</small>
							<button
								ref={closeRef}
								className={styles.btn}
								type="button"
								aria-label="关闭设置"
								onClick={() => setSettings(false)}
							>
								<Icon name="close" />
							</button>
						</div>
						<ErrorLine text={save.error ?? run.error} />
						<div className={styles.scroll}>
							{session && (
								<details className={styles.editTask}>
									<summary>共同任务</summary>
									{input}
									<div className={styles.bar}>
										<span>按当前任务重新开始</span>
										<span className={styles.space} />
										{launch}
									</div>
								</details>
							)}
							<RoomSettings
								browse={() => setPicking(true)}
								members={members}
								change={change}
								add={add}
								cwd={cwd}
								disabled={disabled}
							/>
						</div>
						<div className={styles.drawerFoot}>
							<button
								className={`${styles.btn} ${styles.launch}`}
								type="button"
								onClick={() => setSettings(false)}
							>
								完成设置
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
