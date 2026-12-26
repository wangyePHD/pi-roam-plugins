import { useMemo, useState } from "react";
import s from "./insights.module.css";
import { describe } from "./policy.ts";
import type { Command, LibraryData } from "./types.ts";

type Props = { data: LibraryData; run: (c: Command) => Promise<void> };
type Row = LibraryData["records"][number];
const modes = { lean: "精简", balanced: "均衡", deep: "深入" };
const tabs = ["召回记录", "冲突处理", "记忆质量", "科研经验"] as const;
const fields = ["实验目标", "环境与参数", "结果与指标", "结论与适用条件", "证据路径"];

export function Insights({ data, run }: Props) {
	const [open, toggle] = useState(false);
	const [tab, select] = useState<(typeof tabs)[number]>("召回记录");
	const [pending, setPending] = useState(false);
	const [error, warn] = useState(false);
	const [binding, project] = useState("");
	const [notes, edit] = useState<Record<string, string>>({});
	const mode = data.mode ?? "balanced";
	const conflicts = data.conflicts ?? [];
	const traces = data.traces ?? [];
	const groups = open && tab === "科研经验" ? data.groups.filter((g) => g.binding) : [];
	const text = fields
		.map((k) => (notes[k]?.trim() ? `${k}：${notes[k].trim()}` : ""))
		.filter(Boolean)
		.join("\n");
	const draft = `【实验经验】\n${text}`;
	async function send(c: Command) {
		if (pending) return;
		setPending(true);
		warn(false);
		try {
			await run(c);
		} catch {
			warn(true);
		} finally {
			setPending(false);
		}
	}
	return (
		<section className={s.root} aria-label="记忆洞察">
			<button type="button" className={s.head} aria-expanded={open} onClick={() => toggle(!open)}>
				<strong>记忆洞察</strong>
				<span>
					本机 · {modes[mode]}　冲突 {conflicts.length}
				</span>
				<b aria-hidden="true">{open ? "−" : "＋"}</b>
			</button>
			{open && (
				<fieldset disabled={pending} className={s.body}>
					<div className={s.row}>
						<strong>本机召回预算</strong>
						{(["lean", "balanced", "deep"] as const).map((m) => (
							<button
								key={m}
								type="button"
								aria-pressed={mode === m}
								onClick={() => void send({ op: "quality", mode: m })}
							>
								{modes[m]}
							</button>
						))}
					</div>
					<small>
						每次最多 {mode === "lean" ? 2 : 4} 条 · 预算约 {{ lean: 120, balanced: 240, deep: 480 }[mode]} tokens
					</small>
					<div className={s.row}>
						{tabs.map((t) => (
							<button type="button" key={t} aria-pressed={t === tab} onClick={() => select(t)}>
								{t}
							</button>
						))}
					</div>
					{error && <div role="alert">请求失败，请重试。</div>}
					{tab === "科研经验" ? (
						<div className={s.stack}>
							<small>把可复用的实验经验保存为项目记忆。默认参与私有仓库同步，请勿填写敏感数据。</small>
							<select aria-label="目标项目" value={binding} onChange={(e) => project(e.target.value)}>
								<option value="">{groups.length ? "选择目标项目" : "暂无项目"}</option>
								{groups.map((g) => (
									<option key={g.binding} value={g.binding}>
										{g.name} · {g.binding}
									</option>
								))}
							</select>
							{fields.map((k) => (
								<label key={k}>
									{k}
									<textarea
										rows={2}
										value={notes[k] ?? ""}
										maxLength={800}
										onChange={(e) => edit({ ...notes, [k]: e.target.value })}
									/>
								</label>
							))}
							<div className={s.row}>
								<small>{draft.length}/800 字符</small>
								<button
									type="button"
									disabled={!groups.some((g) => g.binding === binding) || !text || draft.length > 800}
									onClick={() => void send({ op: "save", binding, scope: "project", text: draft })}
								>
									保存到项目
								</button>
							</div>
						</div>
					) : (
						<Review
							key={tab}
							data={data}
							run={send}
							tab={tab}
							total={tab === "召回记录" ? traces.length : conflicts.length}
						/>
					)}
				</fieldset>
			)}
		</section>
	);
}

function Review({ data, run, tab, total }: Props & { tab: string; total: number }) {
	const [index, page] = useState(0);
	const [query, search] = useState("");
	const [choice, choose] = useState("");
	const [linking, link] = useState("");
	const [target, find] = useState("");
	const byId = useMemo(() => new Map(data.records.map((r) => [r.id, r])), [data.records]);
	const names = useMemo(() => new Map(data.groups.map((g) => [g.binding, g.name])), [data.groups]);
	const quality = tab === "记忆质量";
	const list = quality ? data.records.filter((r) => !r.archived && matches(r, query)) : [];
	const size = quality ? 5 : 1;
	const count = quality ? list.length : total;
	const pages = Math.ceil(count / size);
	const current = Math.min(index, Math.max(0, pages - 1));
	const trace = data.traces?.[current];
	const pair = data.conflicts?.[current];
	const a = pair && byId.get(pair.a),
		b = pair && byId.get(pair.b);
	function matches(r: Row, q: string) {
		return `${r.text} ${names.get(r.binding) ?? r.binding} ${r.id}`.toLowerCase().includes(q.trim().toLowerCase());
	}
	function move(i: number) {
		page(i);
		choose("");
		link("");
	}
	function act(
		r: Row,
		action: "yes" | "no" | "confirm" | "restore" | "replace" | "relate" | "unlink",
		other?: string,
	) {
		choose("");
		void run({
			op: "quality",
			action,
			id: r.id,
			revision: r.revision,
			other,
			otherRevision: other ? byId.get(other)?.revision : undefined,
		});
	}
	function card(r: Row, reason?: string) {
		const q = data.quality?.[r.id];
		const related = q?.related ?? [];
		const editing = quality && linking === r.id;
		const candidates = editing
			? data.records
					.filter(
						(x) =>
							x.binding === r.binding &&
							x.id !== r.id &&
							!x.archived &&
							!data.quality?.[x.id]?.replacedBy &&
							!related.includes(x.id) &&
							matches(x, target),
					)
					.slice(0, 6)
			: [];
		return (
			<div key={r.id} className={s.card}>
				<small>
					{r.binding ? (names.get(r.binding) ?? r.binding) : "全局记忆"} ·{" "}
					{q?.origin ? { manual: "手动", explicit: "规则提取", local: "本机提取" }[q.origin] : "历史记录"}
					{r.archived ? " · 已归档" : ""}
					{q?.confirmed ? " · 已确认" : ""}
				</small>
				<div className={s.content}>{r.text}</div>
				<small>{describe(r, q)}</small>
				{reason && <small>召回原因：{reason}</small>}
				{q?.replacedBy && (
					<div>
						已被替代：{byId.get(q.replacedBy)?.text ?? "记录不可用"}{" "}
						<button type="button" onClick={() => act(r, "restore", q.replacedBy)}>
							撤销替代
						</button>
					</div>
				)}
				<div className={s.row}>
					<button type="button" onClick={() => act(r, "yes")}>
						有用 {q?.yes ?? 0}
					</button>
					<button type="button" onClick={() => act(r, "no")}>
						无用 {q?.no ?? 0}
					</button>
					{!q?.confirmed && (
						<button type="button" onClick={() => act(r, "confirm")}>
							确认准确
						</button>
					)}
					{quality && (
						<button
							type="button"
							aria-expanded={editing}
							onClick={() => {
								link(editing ? "" : r.id);
								find("");
							}}
						>
							关联 {related.length}
						</button>
					)}
				</div>
				{editing && (
					<div className={s.stack}>
						{related.map((id) => {
							const other = byId.get(id);
							return other && other.binding === r.binding ? (
								<div key={id}>
									{other.text}{" "}
									<button type="button" onClick={() => act(r, "unlink", id)}>
										解除关联
									</button>
								</div>
							) : null;
						})}
						<input
							aria-label="搜索关联目标"
							placeholder="搜索同分区记忆（最多显示 6 条）"
							value={target}
							onChange={(e) => find(e.target.value)}
						/>
						{candidates.length ? (
							candidates.map((x) => (
								<button type="button" key={x.id} onClick={() => act(r, "relate", x.id)}>
									关联：{x.text}
								</button>
							))
						) : (
							<small>没有可关联的记忆</small>
						)}
					</div>
				)}
			</div>
		);
	}
	function replace(old: Row, next: Row, label: string) {
		const key = JSON.stringify([old.id, old.revision, next.id, next.revision]);
		return choice === key ? (
			<div className={s.row}>
				确认{label}？
				<button type="button" onClick={() => act(old, "replace", next.id)}>
					确认替代
				</button>
				<button type="button" onClick={() => choose("")}>
					取消
				</button>
			</div>
		) : (
			<button type="button" onClick={() => choose(key)}>
				{label}
			</button>
		);
	}
	return (
		<div className={s.stack}>
			{quality && (
				<input
					aria-label="搜索记忆质量"
					placeholder="按内容、项目或 ID 搜索"
					value={query}
					onChange={(e) => {
						search(e.target.value);
						move(0);
					}}
				/>
			)}
			{pages > 1 && (
				<div className={s.row}>
					<button type="button" disabled={!current} onClick={() => move(current - 1)}>
						上一页
					</button>
					{current + 1} / {pages} · 共 {count} 条
					<button type="button" disabled={current + 1 >= pages} onClick={() => move(current + 1)}>
						下一页
					</button>
				</div>
			)}
			{!count ? (
				<small>{quality ? "暂无匹配记忆" : tab === "召回记录" ? "暂无召回记录" : "暂无待处理冲突"}</small>
			) : quality ? (
				list.slice(current * size, current * size + size).map((r) => card(r))
			) : tab === "召回记录" && trace ? (
				<>
					<small>
						{new Date(trace.at).toLocaleString("zh-CN")} · 检索 {trace.ms} ms · {trace.count} 条 · 约{" "}
						{trace.estimated} tokens
					</small>
					{trace.ids.slice(0, 12).map((id, i) => {
						const r = byId.get(id);
						return r ? card(r, trace.reasons[i]) : <small key={id}>记忆已不可用</small>;
					})}
					{!trace.ids.length && <small>{trace.reasons.join("；") || "未召回记忆"}</small>}
					{trace.ids.length > 12 && <small>仅展示前 12 条</small>}
				</>
			) : a && b && pair ? (
				<>
					<strong>{pair.reason}</strong>
					<small>仅影响本机召回，不删除原文。请核对后选择保留的版本。</small>
					<div className={s.compare}>
						<div>
							<strong>版本 A</strong>
							{card(a)}
						</div>
						<div>
							<strong>版本 B</strong>
							{card(b)}
						</div>
					</div>
					{a.binding === b.binding && a.id !== b.id && (
						<div className={s.row}>
							{replace(a, b, "用 B 替代 A")}
							{replace(b, a, "用 A 替代 B")}
						</div>
					)}
				</>
			) : (
				<small>冲突记录已不可用</small>
			)}
		</div>
	);
}
