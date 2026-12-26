import { defineFacet, type SessionId, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, ErrorLine, MemoryIcon, pageHold, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useCallback, useEffect, useRef, useState } from "react";
import { labels } from "./labels.ts";
import { LibraryEntry } from "./library.tsx";
import { Board, p } from "./plugin.ts";
import type { Command, Item, Result, Scope } from "./types.ts";
import styles from "./web.module.css";

const scopes: Record<Scope, string> = { session: "会话", project: "项目", global: "全局" };
const fields = [] as const;
type Target = { session: SessionId; name: string };
let openBoard: ((target: Target) => void) | undefined;
function Hold() {
	const [target, set] = useState<Target>();
	useEffect(() => {
		openBoard = set;
		return () => {
			if (openBoard === set) openBoard = undefined;
		};
	}, []);
	return target
		? createPortal(<Panel key={target.session} {...target} close={() => set(undefined)} />, document.body)
		: null;
}

function ProjectLink({ project, change }: { project: string; change: (command: Command) => Promise<void> }) {
	const [slug, setSlug] = useState(project);
	const [confirming, setConfirming] = useState(false);
	const valid = /^[a-z0-9-]{3,64}$/.test(slug) && slug !== project;
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!valid) return;
				if (project && !confirming) return setConfirming(true);
				setConfirming(false);
				void change({ op: "link", text: slug });
			}}
		>
			<div className={styles.row}>
				<label htmlFor="wy-project-id">项目标识</label>
				<input
					id="wy-project-id"
					className={styles.grow}
					value={slug}
					placeholder="3–64 位小写字母、数字或 -"
					onChange={(e) => {
						setSlug(e.target.value);
						setConfirming(false);
					}}
				/>
				{confirming && (
					<button
						type="button"
						onClick={() => {
							setSlug(project);
							setConfirming(false);
						}}
					>
						取消
					</button>
				)}
				<button type="submit" disabled={!valid}>
					{confirming ? "确认更换" : project ? "更换标识" : "关联项目"}
				</button>
			</div>
			<small>
				{slug && !valid && slug !== project
					? "请输入 3–64 位小写英文字母、数字或连字符。"
					: confirming
						? `确定从 ${project} 更换为 ${slug}？`
						: !project
							? "未绑定，当前使用本地项目 ID。建议先设置标识再新增项目记忆。"
							: ""}
				换机后需手动关联同一标识。使用相同标识会共享记忆，更换不会迁移旧记忆。
			</small>
		</form>
	);
}
function Panel({ session, name, close }: Target & { close: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		if (dialog.current?.showModal) dialog.current.showModal();
		else dialog.current?.setAttribute("open", "");
	}, []);
	const board = useHeld(Board, { session }, fields);
	const ref = board.kind === "ready" ? board.held.plain : undefined;
	const { overlap, error, pending } = useAction(ref);
	const [data, setData] = useState<Result>();
	const [issue, setIssue] = useState<string>();
	const [scope, setScope] = useState<Scope>("session");
	const [query, setQuery] = useState("");
	const [search, setSearch] = useState("");
	const [archive, setArchive] = useState(false);
	const [history, setHistory] = useState<string>();
	const [editor, edit] = useState<{ item?: Item; text: string; localOnly?: boolean }>();
	const [forget, confirm] = useState<string>();
	const [settings, showSettings] = useState(false);
	const [epoch, refresh] = useState(0);
	const request = useCallback(
		async (command: Command) => {
			if (!ref) return;
			const r = await overlap(
				async (ctx) => JSON.parse((await ref.run({ json: JSON.stringify(command) }, ctx)).json) as Result,
			);
			if (r.kind === "done") return r.value;
		},
		[ref, overlap],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: epoch reloads the same view after a mutation.
	useEffect(() => {
		let live = true;
		setIssue(undefined);
		setData(undefined);
		confirm(undefined);
		const command: Command = history
			? { op: "history", scope, id: history }
			: search
				? { op: "search", scope, text: search, archived: archive }
				: { op: "list", scope, archived: archive };
		void request(command).then((result) => {
			if (live && result) {
				setIssue(result.error);
				setData(result);
			}
		});
		return () => {
			live = false;
		};
	}, [request, scope, history, search, archive, epoch]);
	async function change(command: Command) {
		setIssue(undefined);
		const result = await request(command);
		if (!result) return;
		if (result.error) {
			setIssue(result.error);
			return;
		}
		if (command.op === "save") {
			setArchive(false);
			setSearch("");
			setQuery("");
		}
		edit(undefined);
		refresh((n) => n + 1);
	}
	const sync = data?.sync;
	const usage = data?.usage;
	const items = (data?.items ?? [])
		.filter((i) => history || (i.scope === scope && i.archived === archive))
		.sort((a, b) =>
			history ? b.revision - a.revision : search ? 0 : Number(b.pinned) - Number(a.pinned) || b.updated - a.updated,
		);
	const failure =
		board.kind === "failed"
			? board.error
			: board.kind === "unavailable"
				? "仅 Pi 所有者可管理记忆。"
				: error || issue;
	return (
		<dialog className={styles.memory} ref={dialog} aria-label="记忆管理" onClose={close}>
			<header>
				<strong>记忆管理</strong>
				<small className={styles.grow} title={name}>
					{name}
				</small>
				{data && !history && (
					<label>
						<input
							type="checkbox"
							checked={data.enabled}
							disabled={pending || !!editor}
							onChange={(e) => void change({ op: "settings", enabled: e.target.checked })}
						/>{" "}
						自动记忆
					</label>
				)}
				<button type="button" onClick={close} aria-label="关闭">
					×
				</button>
			</header>
			<fieldset disabled={pending}>
				{failure && <ErrorLine text={failure} />}
				{pending && <output>处理中…</output>}
				{sync && !editor && !history && (
					<>
						<div className={styles.row}>
							<small>
								同步：{sync.state} · {sync.last ? new Date(sync.last).toLocaleString("zh-CN") : "尚未同步"}
							</small>
							<small className={styles.grow} title={sync.project}>
								{sync.inProject ? `项目：${sync.project || "未绑定"}` : "不在项目中"}
							</small>
							<button type="button" onClick={() => void change({ op: "sync" })}>
								立即同步
							</button>
							{sync.inProject && (
								<button type="button" aria-expanded={settings} onClick={() => showSettings(!settings)}>
									同步与提取设置
								</button>
							)}
						</div>
						{sync.inProject && settings && (
							<article>
								<ProjectLink key={sync.project} project={sync.project} change={change} />
								<label>
									<input
										type="checkbox"
										checked={sync.smart}
										aria-describedby="wy-smart-info"
										onChange={(e) => void change({ op: "settings", smart: e.target.checked })}
									/>{" "}
									智能提取
								</label>
								<small id="wy-smart-info">
									开启后仅用本机
									Ollama（qwen3:1.7b）总结过滤后的问答，不会另发给当前模型或云端模型。失败时仅使用规则提取。
									每个会话满 5 轮或空闲 90
									秒后合批处理。待处理问答仅缓存在内存中，重启后丢弃。通过校验的项目摘要将同步至 GitHub
									私有仓库。
								</small>
								{usage && (
									<>
										<strong>本项目 · 本机累计</strong>
										<div>
											注入 {usage.injections} 次（估计 {usage.estimated} Token） · 跳过 {usage.skipped} 次
										</div>
										<div>
											本地模型实际用量：输入 {usage.prompt} Token · 输出 {usage.output} Token
										</div>
										<div>
											合批 {usage.batches} 次 · 失败 {usage.failures} 次 · 最近召回压缩 {usage.merged} 条
										</div>
										<div className={styles.row}>
											<span>当前待处理 {usage.queued} 轮</span>
											{sync.smart && (
												<button
													type="button"
													disabled={!usage.queued}
													onClick={() => void change({ op: "flush" })}
												>
													立即合批
												</button>
											)}
										</div>
									</>
								)}
							</article>
						)}
					</>
				)}
				{ref && !editor && !history && (
					<>
						<div className={styles.row}>
							{(Object.keys(scopes) as Scope[])
								.filter((s) => s !== "project" || sync?.inProject !== false)
								.map((s) => (
									<button type="button" key={s} aria-pressed={s === scope} onClick={() => setScope(s)}>
										{scopes[s]}
									</button>
								))}
							<span className={styles.grow} />
							<button type="button" aria-pressed={archive} onClick={() => setArchive(!archive)}>
								已归档
							</button>
							<button type="button" className={styles.primary} onClick={() => edit({ text: "" })}>
								＋ 新增
							</button>
						</div>
						<form
							className={styles.row}
							onSubmit={(e) => {
								e.preventDefault();
								setSearch(query.trim());
								refresh((n) => n + 1);
							}}
						>
							<input
								type="search"
								className={styles.grow}
								aria-label="搜索记忆"
								placeholder={`搜索${scopes[scope]}记忆`}
								value={query}
								onChange={(e) => {
									setQuery(e.target.value);
									if (!e.target.value) setSearch("");
								}}
							/>
							<button type="submit">搜索</button>
							{search && (
								<button
									type="button"
									onClick={() => {
										setQuery("");
										setSearch("");
									}}
								>
									清除
								</button>
							)}
						</form>
					</>
				)}
				{editor ? (
					<form
						onSubmit={(e) => {
							e.preventDefault();
							const i = editor.item;
							const text = editor.text.trim();
							if (text)
								void change(
									i
										? { op: "update", scope, id: i.id, revision: i.revision, text }
										: {
												op: "save",
												scope,
												text,
												...(editor.localOnly || (sync && scope === "session") ? { localOnly: true } : {}),
											},
								);
						}}
					>
						<label>
							{editor.item ? "编辑" : "新增"} · {scopes[scope]}记忆
							<textarea
								rows={6}
								value={editor.text}
								placeholder="输入要记住的内容…"
								onChange={(e) => edit({ ...editor, text: e.target.value })}
							/>
						</label>
						{sync &&
							!editor.item &&
							(scope === "session" ? (
								<small>会话记忆仅保留在本地。</small>
							) : (
								<div className={styles.row}>
									<label>
										<input
											type="checkbox"
											checked={!!editor.localOnly}
											onChange={(e) => edit({ ...editor, localOnly: e.target.checked })}
										/>{" "}
										仅保留在本地
									</label>
									<small>未勾选时可同步到私有 GitHub 仓库。</small>
								</div>
							))}
						<div className={styles.row}>
							<span className={styles.grow} />
							<button
								type="button"
								onClick={() => {
									edit(undefined);
									refresh((n) => n + 1);
								}}
							>
								取消
							</button>
							<button className={styles.primary} type="submit" disabled={!editor.text.trim()}>
								保存
							</button>
						</div>
					</form>
				) : (
					<>
						{history && (
							<div className={styles.row}>
								<button type="button" onClick={() => setHistory(undefined)}>
									← 返回
								</button>
								<strong>版本历史</strong>
							</div>
						)}
						{data && !failure && !items.length && (
							<small>
								{history
									? "暂无历史版本"
									: search
										? "未找到相关记忆"
										: archive
											? "暂无归档记忆"
											: "暂无记忆，点击「新增」写下第一条。"}
							</small>
						)}
						<div className={styles.list}>
							{items.map((i) => {
								const base = { scope, id: i.id, revision: i.revision };
								return (
									<article key={`${i.id}:${i.revision}`}>
										<small>
											{i.localOnly || (sync && scope === "session") ? "仅本地 · " : ""}
											{i.pinned ? "置顶 · " : ""}
											{i.archived ? "已归档 · " : ""}v{i.revision} ·{" "}
											{new Date(i.updated).toLocaleString("zh-CN")} · {i.source}
										</small>
										<div className={styles.body}>{i.text}</div>
										{!history && (
											<div className={styles.row}>
												{forget === i.id ? (
													<>
														<strong>确认遗忘这条记忆？</strong>
														<button type="button" onClick={() => confirm(undefined)}>
															取消
														</button>
														<button type="button" onClick={() => void change({ ...base, op: "forget" })}>
															确认遗忘
														</button>
													</>
												) : (
													<>
														<button type="button" onClick={() => edit({ item: i, text: i.text })}>
															编辑
														</button>
														<button
															type="button"
															onClick={() => void change({ ...base, op: "update", pinned: !i.pinned })}
														>
															{i.pinned ? "取消置顶" : "置顶"}
														</button>
														<button
															type="button"
															onClick={() =>
																void change({ ...base, op: "update", archived: !i.archived })
															}
														>
															{i.archived ? "恢复" : "归档"}
														</button>
														<button type="button" onClick={() => setHistory(i.id)}>
															历史
														</button>
														<span className={styles.grow} />
														<button type="button" onClick={() => confirm(i.id)}>
															遗忘
														</button>
													</>
												)}
											</div>
										)}
									</article>
								);
							})}
						</div>
					</>
				)}
			</fieldset>
		</dialog>
	);
}
export default defineFacet((_, self) => {
	self.contribute(Translations, labels.translations);
	pageHold(self, Hold);
	self.contribute(CodingRailSections, [
		{ slot: "header", order: 1, part: p.id("after-new-memory"), component: LibraryEntry },
	]);
	self.contribute(CodingRailActions, [
		{
			id: p.id("manage"),
			order: 36,
			title: labels.message("open"),
			icon: MemoryIcon,
			appliesTo: (r) => r.kind === "workspace" && r.workspaceKind === SessionWorkspace.name,
			async run(row) {
				if (row.kind === "workspace") openBoard?.({ session: sessionOf(row.workspace), name: row.name });
			},
		},
	]);
});
