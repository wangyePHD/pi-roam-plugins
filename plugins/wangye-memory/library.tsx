import { createPortal, MemoryIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { Insights } from "./insights.tsx";
import styles from "./library.module.css";
import { Overview } from "./overview.tsx";
import { Library } from "./plugin.ts";
import { dayKey } from "./stats.ts";
import type { Command, LibraryData } from "./types.ts";

const fields = [] as const;
const paths = {
	chart: "M4 19V9h3v10H4Zm6 0V4h3v15h-3Zm6 0v-7h3v7h-3Z",
	stack: "M12 3 2 8l10 5 10-5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5",
	globe: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
	folder: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18",
	plus: "M5 12h14M12 5v14",
	close: "M6 6l12 12M18 6 6 18",
	search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
	refresh: "M20 10a8 8 0 1 0-1 6M20 5v5h-5",
	down: "m6 9 6 6 6-6",
	next: "m9 6 6 6-6 6",
	pin: "m15 3 6 6-2 1-5 4-1 5-8-8 5-1 4-5ZM9 15l-6 6",
	more: "M5 12h.1M12 12h.1M19 12h.1",
};
function Glyph({ name }: { name: keyof typeof paths }) {
	return (
		<svg
			aria-hidden="true"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={name === "more" ? 3.2 : 1.7}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={paths[name]} />
		</svg>
	);
}
function dateLabel(n: number) {
	const d = new Date(n);
	const now = new Date();
	const same = d.toDateString() === now.toDateString();
	return same
		? d.toTimeString().slice(0, 5)
		: `${d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日`;
}

export function LibraryEntry() {
	const [open, set] = useState(false);
	return (
		<>
			<button type="button" className={styles.rail} onClick={() => set(true)}>
				<MemoryIcon />
				记忆中心
				<Glyph name="next" />
			</button>
			{open && createPortal(<Center close={() => set(false)} />, document.body)}
		</>
	);
}
type Row = LibraryData["records"][number];
function Center({ close }: { close: () => void }) {
	const modal = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const m = modal.current;
		if (m?.showModal) m.showModal();
		else m?.setAttribute("open", "");
	}, []);
	const board = useHeld(Library, {}, fields);
	const ref = board.kind === "ready" ? board.held.plain : undefined;
	const { overlap, pending, error } = useAction(ref);
	const [data, set] = useState<LibraryData>();
	const [issue, warn] = useState("");
	const [tab, choose] = useState("@");
	const [day, setDay] = useState("");
	const [query, search] = useState("");
	const [filter, select] = useState("active");
	const [limit, more] = useState(40);
	const [draft, edit] = useState<{ binding: string; text: string; local: boolean; row?: Row }>();
	const [actions, toggle] = useState("");
	const [deleting, confirm] = useState("");
	const ask = useCallback((id: string) => {
		confirm(id);
		if (!id) toggle("");
	}, []);
	const run = useCallback(
		async (c: Command) => {
			if (!ref) return;
			warn("");
			const r = await overlap(
				async (ctx) => JSON.parse((await ref.run({ json: JSON.stringify(c) }, ctx)).json) as LibraryData,
			);
			if (r.kind !== "done") return;
			if (r.value.error) {
				warn(r.value.error);
				if (c.op === "list" || r.value.error.includes("所有者")) set(undefined);
				return;
			}
			set(r.value);
			edit(undefined);
			ask("");
			if (c.op === "save") {
				choose(c.binding ?? "");
				setDay("");
				search("");
				select("active");
			}
		},
		[ref, overlap, ask],
	);
	useEffect(() => {
		void run({ op: "list" });
	}, [run]);
	const raw = data?.groups ?? [];
	const singles = new Set<string>();
	const duplicates = new Set<string>();
	for (const { name } of raw) {
		if (singles.has(name)) duplicates.add(name);
		singles.add(name);
	}
	const groups = raw.map((g) => (duplicates.has(g.name) ? { ...g, name: `${g.name} · ${g.binding}` } : g));
	const rows = data?.records ?? [];
	const live = rows.filter((x) => !x.archived);
	const global = live.filter((x) => !x.binding).length;
	const project = live.length - global;
	const names = new Map(groups.map((g) => [g.binding, g.name]));
	names.set("", "全局记忆");
	const title =
		tab === "@" ? "记忆总览" : tab === "*" ? "全部记忆" : tab === "+" ? "项目记忆" : (names.get(tab) ?? tab);
	const counts = new Map<string, number>();
	for (const x of live) counts.set(x.binding, (counts.get(x.binding) ?? 0) + 1);
	const sections = [
		{ binding: "*", name: "全部记忆", n: live.length },
		{ binding: "", name: "全局记忆", n: global },
		{ binding: "+", name: "项目记忆", n: project },
		...groups
			.map((g) => ({ ...g, n: counts.get(g.binding) ?? 0 }))
			.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
	];
	function go(v: string, date = "") {
		setDay(date);
		choose(v);
		search("");
		select("active");
		ask("");
		more(40);
	}
	const q = query.trim().toLowerCase();
	const shown = rows
		.filter(
			(x) =>
				(tab === "*" || (tab === "+" ? !!x.binding : x.binding === tab)) &&
				x.archived === (filter === "archive") &&
				(!day || dayKey(new Date(x.updated)) === day) &&
				(filter !== "pinned" || x.pinned) &&
				(filter !== "local" || x.localOnly) &&
				`${x.text} ${names.get(x.binding)} ${x.binding}`.toLowerCase().includes(q),
		)
		.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
	const color = (id: string) => Math.max(0, sections.findIndex((g) => g.binding === id) - 3) % 5;
	const add = () =>
		edit({
			binding: tab === "@" || tab === "*" ? "" : tab === "+" ? (groups[0]?.binding ?? "") : tab,
			text: "",
			local: false,
		});
	return (
		<dialog
			ref={modal}
			className={styles.center}
			aria-label="记忆中心"
			onClose={close}
			onCancel={(e) => {
				if (actions) {
					e.preventDefault();
					ask("");
				}
			}}
		>
			{(issue || error || board.kind === "failed") && (
				<div className={`${styles.danger} ${styles.warning}`} role="alert">
					{issue || "无法加载记忆，请刷新重试"}
				</div>
			)}
			{!data ? (
				<div className={styles.empty}>
					<MemoryIcon />
					{issue || error || board.kind === "failed" ? "暂无可用数据" : "正在读取本机记忆…"}
					<button type="button" onClick={close}>
						关闭
					</button>
				</div>
			) : (
				<div className={styles.split}>
					<aside aria-label="记忆分区">
						<div className={`${styles.bar} ${styles.brand}`}>
							<MemoryIcon />
							记忆中心
						</div>
						<div className={styles.navigation}>
							<button type="button" disabled={!!draft} aria-pressed={tab === "@"} onClick={() => go("@")}>
								<Glyph name="chart" />
								<span className={styles.fill}>记忆总览</span>
							</button>
							{sections.map((g, i) => (
								<div key={g.binding}>
									{i === 3 && <small>我的项目</small>}
									<button
										type="button"
										title={g.binding.length > 1 ? g.binding : g.name}
										disabled={!!draft}
										aria-pressed={tab === g.binding}
										onClick={() => go(g.binding)}
									>
										{i < 3 ? (
											<Glyph name={i === 0 ? "stack" : i === 1 ? "globe" : "folder"} />
										) : (
											<i className={styles.dot} data-color={color(g.binding)} />
										)}
										<span className={styles.fill}>{g.name}</span>
										<b>{g.n}</b>
									</button>
								</div>
							))}
						</div>
						<div className={`${styles.sync} ${styles.bar}`}>
							<i className={styles.dot} data-synced={data.state === "已同步"} />
							<small className={styles.fill} title={data.last ? new Date(data.last).toLocaleString() : ""}>
								{data.state}
							</small>
							<button
								type="button"
								className={styles.icon}
								aria-label="刷新"
								title="刷新"
								disabled={pending || !!draft}
								onClick={() => void run({ op: "list" })}
							>
								<Glyph name="refresh" />
							</button>
						</div>
					</aside>
					<main>
						{draft ? (
							<form
								className={styles.list}
								onSubmit={(e) => {
									e.preventDefault();
									if (!draft.text.trim() || pending) return;
									void run({
										op: draft.row ? "update" : "save",
										scope: draft.binding ? "project" : "global",
										binding: draft.binding,
										text: draft.text.trim(),
										...(draft.row
											? { id: draft.row.id, revision: draft.row.revision }
											: { localOnly: draft.local }),
									});
								}}
							>
								<div className={`${styles.bar} ${styles.heading}`}>
									<h2 className={styles.fill}>{draft.row ? "编辑记忆" : "新增记忆"}</h2>
									<button type="button" className={styles.icon} aria-label="关闭记忆中心" onClick={close}>
										<Glyph name="close" />
									</button>
								</div>
								<label>
									保存位置　
									<select
										disabled={!!draft.row}
										value={draft.binding}
										onChange={(e) => edit({ ...draft, binding: e.target.value })}
									>
										{[...names].map(([id, name]) => (
											<option key={id} value={id}>
												{id ? `项目 · ${name}` : name}
											</option>
										))}
									</select>
								</label>
								<textarea
									aria-label="记忆正文"
									placeholder="写下一条希望长期保留的偏好或项目事实"
									maxLength={800}
									value={draft.text}
									onChange={(e) => edit({ ...draft, text: e.target.value })}
								/>
								<div className={styles.bar}>
									<label className={styles.fill}>
										<input
											type="checkbox"
											checked={draft.local}
											disabled={!!draft.row}
											onChange={(e) => edit({ ...draft, local: e.target.checked })}
										/>{" "}
										仅保留在本机
									</label>
									<small>{draft.text.length} / 800</small>
								</div>
								<p className={styles.meta}>
									{draft.local
										? "不经 Git 同步，仍可用于模型召回。"
										: "可同步至 GitHub 私有仓库，请勿填写密码或密钥。"}
								</p>
								<div className={styles.bar}>
									<button className={styles.primary} disabled={!draft.text.trim() || pending} type="submit">
										保存
									</button>
									<button
										type="button"
										disabled={pending}
										onClick={() => {
											edit(undefined);
											warn("");
										}}
									>
										取消
									</button>
								</div>
							</form>
						) : (
							<>
								<div className={`${styles.bar} ${styles.heading}`}>
									<h2 className={styles.desktop} title={title}>
										{title}
									</h2>
									{tab !== "@" && <span className={`${styles.count} ${styles.desktop}`}>{shown.length}</span>}
									<select
										className={styles.mobile}
										aria-label="选择记忆分区"
										value={tab}
										onChange={(e) => go(e.target.value)}
									>
										<option value="@">记忆总览</option>
										{sections.map((g) => (
											<option key={g.binding} value={g.binding}>
												{g.name} · {g.n}
											</option>
										))}
									</select>
									<span className={styles.fill} />
									<button
										type="button"
										className={`${styles.icon} ${styles.mobile}`}
										aria-label="刷新列表"
										disabled={pending}
										onClick={() => void run({ op: "list" })}
									>
										<Glyph name="refresh" />
									</button>
									{tab === "@" && (
										<button
											type="button"
											aria-label="搜索全部记忆"
											title="搜索全部记忆"
											className={styles.icon}
											onClick={() => {
												go("*");
												requestAnimationFrame(() =>
													modal.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus(),
												);
											}}
										>
											<Glyph name="search" />
										</button>
									)}
									<button
										type="button"
										className={styles.primary}
										aria-label="新增记忆"
										onClick={add}
										disabled={pending || (tab === "+" && !groups.length)}
									>
										<Glyph name="plus" />
										新增
									</button>
									<button type="button" className={styles.icon} aria-label="关闭记忆中心" onClick={close}>
										<Glyph name="close" />
									</button>
								</div>
								{tab === "@" ? (
									<Overview data={data} rows={live} globalCount={global} projects={sections.slice(3)} go={go}>
										<Insights data={data} run={run} />
									</Overview>
								) : (
									<>
										{day && (
											<div>
												<button type="button" onClick={() => setDay("")}>
													更新于 {day} <Glyph name="close" />
												</button>
											</div>
										)}
										<div className={`${styles.bar} ${styles.tools}`}>
											<label className={`${styles.bar} ${styles.fill} ${styles.find}`}>
												<Glyph name="search" />
												<input
													type="search"
													className={styles.fill}
													aria-label="搜索记忆"
													placeholder="搜索正文或项目名"
													value={query}
													onChange={(e) => {
														search(e.target.value);
														more(40);
														ask("");
													}}
												/>
											</label>
											<div className={`${styles.picker} ${styles.bar}`}>
												<select
													aria-label="筛选记忆"
													value={filter}
													onChange={(e) => {
														select(e.target.value);
														more(40);
														ask("");
													}}
												>
													<option value="active">使用中</option>
													<option value="pinned">已置顶</option>
													<option value="local">仅本机</option>
													<option value="archive">已归档</option>
												</select>
												<Glyph name="down" />
											</div>
										</div>
										<div className={styles.list} key={`${tab}/${filter}/${q}`}>
											{!shown.length && (
												<div className={styles.empty}>
													<MemoryIcon />
													{q
														? "没有匹配的记忆，试试其他关键词。"
														: filter !== "active"
															? "没有符合筛选条件的记忆。"
															: tab === "+" && !groups.length
																? "还没有关联的项目。使用项目会话后，这里会自动列出项目。"
																: "这里还没有记忆。点击「新增记忆」写下第一条。"}
												</div>
											)}
											{shown.slice(0, limit).map((x) => {
												const base = { binding: x.binding, id: x.id, scope: x.scope, revision: x.revision };
												return (
													<article key={x.id}>
														<p>{x.text}</p>
														<button
															type="button"
															className={`${styles.options} ${styles.icon}`}
															aria-label="更多操作"
															aria-expanded={actions === x.id}
															onClick={() => {
																confirm("");
																toggle(actions === x.id ? "" : x.id);
															}}
														>
															<Glyph name="more" />
														</button>
														<div className={`${styles.bar} ${styles.meta}`}>
															{x.pinned && <Glyph name="pin" />}
															{x.binding ? (
																<i className={styles.dot} data-color={color(x.binding)} />
															) : (
																<Glyph name="globe" />
															)}
															<span className={styles.tag} title={names.get(x.binding)}>
																{names.get(x.binding)}
															</span>
															<time title={new Date(x.updated).toLocaleString()}>
																{dateLabel(x.updated)}
															</time>
															{x.localOnly && <span>仅本机</span>}
														</div>
														{actions === x.id && (
															<div className={`${styles.bar} ${styles.actions}`}>
																{deleting === x.id ? (
																	<>
																		<small>删除后不再召回，Git 历史仍保留。</small>
																		<button
																			type="button"
																			disabled={pending}
																			className={styles.danger}
																			onClick={() => void run({ ...base, op: "forget" })}
																		>
																			确认删除
																		</button>
																		<button type="button" onClick={() => ask("")}>
																			取消
																		</button>
																	</>
																) : (
																	<>
																		<button
																			type="button"
																			disabled={pending}
																			onClick={() =>
																				edit({
																					binding: x.binding,
																					text: x.text,
																					local: !!x.localOnly,
																					row: x,
																				})
																			}
																		>
																			编辑
																		</button>
																		<button
																			type="button"
																			disabled={pending}
																			onClick={() =>
																				void run({ ...base, op: "update", pinned: !x.pinned })
																			}
																		>
																			{x.pinned ? "取消置顶" : "置顶"}
																		</button>
																		<button
																			type="button"
																			disabled={pending}
																			onClick={() =>
																				void run({ ...base, op: "update", archived: !x.archived })
																			}
																		>
																			{x.archived ? "恢复" : "归档"}
																		</button>
																		<span className={styles.fill} />
																		<button
																			type="button"
																			className={styles.danger}
																			disabled={pending}
																			onClick={() => ask(x.id)}
																		>
																			删除
																		</button>
																	</>
																)}
															</div>
														)}
													</article>
												);
											})}
											{limit < shown.length && (
												<button type="button" onClick={() => more(limit + 40)}>
													显示更多
												</button>
											)}
										</div>
									</>
								)}
							</>
						)}
					</main>
				</div>
			)}
		</dialog>
	);
}
