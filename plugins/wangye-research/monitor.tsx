import { useLayoutEffect, useRef, useState } from "react";
import s from "./monitor.module.css";
import type { Block } from "./types.ts";
export const isMonitor = (path: string) =>
	/^\.monitor\/(summary\.tsv|gpu\.tsv|live\.log|events\.log|runs\.tsv)$/.test(path);
const pct = (n: number) => `${Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0))}%`;
function Bar({ n }: { n: number }) {
	return (
		<div className={s.track}>
			<div style={{ width: pct(n) }} />
		</div>
	);
}
function eventType(text: string) {
	if (/异常|失败|错误/.test(text)) return ["red", "异常"];
	if (/GPU|推理|评测/.test(text)) return ["mint", "算力"];
	if (/模型|获取|下载/.test(text)) return ["blue", "模型"];
	if (/摘要|视频|核对|测试/.test(text)) return ["gold", "核验"];
	if (/编写|脚本|修改|配置/.test(text)) return ["purple", "代码"];
	return ["blue", "操作"];
}
function Activity({ rows }: { rows: string[] }) {
	const ref = useRef<HTMLDivElement>(null);
	const [snapshot, freeze] = useState<string[] | null>(null);
	const visible = snapshot ?? rows;
	const last = (a: string[]) => Number(a.at(-1)?.split("\t")[0] ?? 0);
	const unseen = Math.max(0, last(rows) - last(visible));
	const end = last(rows);
	useLayoutEffect(() => {
		const box = ref.current;
		if (box && !snapshot && end > 0) box.scrollTop = box.scrollHeight;
	}, [snapshot, end]);
	if (!rows.length) return null;
	return (
		<>
			<div className={s.historyHead}>
				<span>操作记录 · {visible.length} 条</span>
				<button type="button" data-c={snapshot ? "blue" : "mint"} onClick={() => freeze(snapshot ? null : rows)}>
					{snapshot ? `${unseen ? `新增 ${unseen} 条 · ` : ""}回到最新 ↓` : "● 跟随最新"}
				</button>
			</div>
			<section
				ref={ref}
				className={s.history}
				aria-label="实时动态历史，向上滚动查看之前的操作"
				onScroll={(e) => {
					const el = e.currentTarget;
					const bottom = el.scrollHeight - el.clientHeight - el.scrollTop < 5;
					if (bottom && snapshot) freeze(null);
					else if (!bottom && !snapshot) freeze(rows);
				}}
			>
				{visible.map((row) => {
					const [id, when, flag, duration, where, desc, detail] = row.split("\t");
					const [color, name] = eventType(`${flag} ${desc}`);
					return (
						<div key={id} data-c={color} className={s.record}>
							<div className={s.meta}>
								<time>{when}</time>
								<span className={s.tag}>{name}</span>
								<span>{where}</span>
								<span>{duration}</span>
							</div>
							<div className={s.description}>
								<b>{desc}</b>
								{detail && <span>{detail}</span>}
							</div>
						</div>
					);
				})}
			</section>
		</>
	);
}

export function monitor(path: string, b: Block) {
	if (b.kind === "table" && path.endsWith("summary.tsv") && b.rows[0])
		return (
			<div className={s.kpis}>
				{b.rows[0].map((v, i) => {
					const [val, limit] = String(v).split(" / ");
					const label = ["用时 · min", "计费 · USD", "实验 · 轮"][i];
					return (
						<div key={label} data-c={["blue", "purple", "mint"][i]}>
							<span>{label}</span>
							<strong>{val}</strong>
							{limit ? (
								<>
									<Bar n={(100 * Number(val?.replace("$", ""))) / Number(limit?.replace("$", ""))} />
									<span>
										{i ? "软阈值" : "限时"} {limit}
									</span>
								</>
							) : (
								<span>{Number(v) ? "已记录" : "等待首轮"}</span>
							)}
						</div>
					);
				})}
			</div>
		);
	if (b.kind === "table" && path.endsWith("gpu.tsv") && b.rows.length === 4)
		return (
			<>
				<div className={s.gpus}>
					{b.rows.map(([id, util, mem, temp, power]) => {
						const u = Number.parseFloat(String(util));
						const [used, capacity] = String(mem).split("/").map(Number);
						const c = u >= 90 ? "gold" : u > 0 ? "mint" : "gray";
						return (
							<div className={s.gpu} key={id} data-c={c}>
								<div className={s.top}>
									<b>GPU {id}</b>
									<span className={s.tag}>{u >= 90 ? "高负载" : u > 0 ? "计算中" : "利用率 0%"}</span>
								</div>
								<div className={s.dialRow}>
									<div
										className={s.dial}
										style={{ background: `conic-gradient(var(--accent) ${pct(u)},var(--line) 0)` }}
									>
										<b>{util}</b>
									</div>
									<div className={s.sensors}>
										<b data-c={Number.parseFloat(String(temp)) >= 80 ? "red" : c}>{temp}</b>
										<span>{power}</span>
									</div>
								</div>
								<div data-c="purple">
									<div className={s.mem}>
										显存 <b>{mem} GiB</b>
									</div>
									<Bar n={(100 * Number(used)) / Number(capacity)} />
								</div>
							</div>
						);
					})}
				</div>
				<div className={s.foot}>整卡采样 {b.rows[0]?.[5]} · 含其他进程</div>
			</>
		);
	if (b.kind === "log" && path.endsWith("events.log")) {
		const seen = new Map<string, number>();
		return (
			<div className={s.events}>
				{b.text
					.trim()
					.split("\n")
					.map((line) => {
						const [time, flag, ...rest] = line.split(/\s{2,}/);
						const [c, name] = eventType(line);
						const k = (seen.get(line) ?? 0) + 1;
						seen.set(line, k);
						return (
							<div key={`${line}-${k}`} data-c={c}>
								<time>{time}</time>
								<span className={s.tag}>{name}</span>
								<span title={flag}>{rest.join(" ") || flag}</span>
							</div>
						);
					})}
			</div>
		);
	}
	if (b.kind === "log" && path.endsWith("live.log")) {
		const [header, history] = b.text.split("\n---HISTORY---\n");
		const [first, ...body] = (header ?? "").trim().split("\n");
		const [state, ...tail] = (first ?? "").split(/\s*·\s*/);
		const c = state === "运行中" ? "mint" : /失败|中断/.test(state ?? "") ? "red" : "gold";
		return (
			<div className={s.live} data-c={c}>
				<div className={s.top}>
					<b className={s.tag}>● {state}</b>
					<span>{tail.join(" · ")}</span>
				</div>
				{body.map((line) => {
					const [kind, desc, ...more] = line.split(/\s{2,}/);
					const action = /^(最近操作|执行中)/.test(line);
					return action ? (
						<div key={line} className={s.action} data-c={eventType(line)[0]}>
							<span className={s.tag}>{kind}</span>
							<b>{desc}</b> {more.join(" ")}
						</div>
					) : (
						<div key={line} className={s.detail}>
							{line.split(/(报错 [1-9]\d* 次)/).map((t) =>
								/报错 [1-9]/.test(t) ? (
									<b data-c="red" key={t}>
										{t}
									</b>
								) : (
									t
								),
							)}
						</div>
					);
				})}
				<Activity rows={history?.trim().split("\n").filter(Boolean) ?? []} />
			</div>
		);
	}
	if (b.kind === "table" && path.endsWith("runs.tsv")) {
		if (b.rows[0]?.[0] === "—")
			return (
				<div className={s.empty}>
					<b>等待首次实测</b> · P95 越低越好
				</div>
			);
		const max = Math.max(1, ...b.rows.map((r) => Number(r[2]) || 0));
		return (
			<div className={s.events}>
				{b.rows.map(([id, status, val]) => (
					<div
						key={id}
						data-c={status === "保留" ? "mint" : status === "失败" ? "red" : status === "舍弃" ? "gold" : "blue"}
					>
						<time>#{id}</time>
						<span className={s.tag}>{status}</span>
						<Bar n={(100 * Number(val)) / max} />
						<b>{val} ms</b>
					</div>
				))}
			</div>
		);
	}
	return null;
}
