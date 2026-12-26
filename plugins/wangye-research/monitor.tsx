import { useLayoutEffect, useRef, useState } from "react";
import s from "./monitor.module.css";
import type { Block } from "./types.ts";
export const isMonitor = (path: string) =>
	/^\.monitor\/(quality\.tsv|progress\.tsv|summary\.tsv|gpu\.tsv|live\.log|events\.log|runs\.tsv)$/.test(path);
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
	const [filter, setFilter] = useState("全部");
	const match = (row: string) => {
		const [, , , duration, where] = row.split("\t");
		const result = where?.startsWith("GPU ");
		return filter === "全部" || (filter === "逐题" ? result : !result && duration !== "汇总" && duration !== "采样");
	};
	const visible = (snapshot ?? rows).filter(match).reverse();
	const last = (a: string[]) => Number(a.at(-1)?.split("\t")[0] ?? 0);
	const unseen = snapshot ? rows.filter((row) => match(row) && Number(row.split("\t")[0]) > last(snapshot)).length : 0;
	const end = last(rows.filter(match));
	useLayoutEffect(() => {
		const box = ref.current;
		if (box && !snapshot && end > 0) box.scrollTop = 0;
	}, [snapshot, end]);
	if (!rows.length) return null;
	return (
		<>
			<div className={s.historyHead}>
				<div className={s.filters}>
					{["全部", "智能体", "逐题"].map((name) => (
						<button
							type="button"
							key={name}
							aria-pressed={filter === name}
							onClick={() => {
								setFilter(name);
								freeze(null);
							}}
						>
							{name}
						</button>
					))}
				</div>
				<button type="button" data-c={snapshot ? "blue" : "mint"} onClick={() => freeze(snapshot ? null : rows)}>
					{snapshot ? `${unseen ? `新增 ${unseen} 条 · ` : ""}回到最新 ↑` : "● 跟随最新"}
				</button>
			</div>
			<section
				ref={ref}
				className={s.history}
				aria-label="实时动态，最新在上，向下滚动查看历史记录"
				onScroll={(e) => {
					const atTop = e.currentTarget.scrollTop < 5;
					if (atTop && snapshot) freeze(null);
					else if (!atTop && !snapshot) freeze(rows);
				}}
			>
				{!visible.length && <div className={s.empty}>暂无此类记录</div>}
				{visible.map((row) => {
					const [id, when, flag, duration, where, desc, detail] = row.split("\t");
					const [color, name] = where?.startsWith("GPU ")
						? ["mint", "已写入"]
						: duration === "汇总"
							? ["blue", "汇总"]
							: eventType(`${flag} ${desc}`);
					return (
						<div key={id} data-c={color} className={s.record}>
							<div className={s.meta}>
								<time>{when}</time>
								<span className={s.tag}>{name}</span>
								<span>{where}</span>
								<span>{duration}</span>
							</div>
							<div className={s.description}>
								<b>{where?.startsWith("GPU ") ? desc?.replace(/已写入$/, "") : desc}</b>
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
	if (b.kind === "table" && path.endsWith("quality.tsv") && b.columns.length === 15) {
		return (
			<>
				<div className={s.quality}>
					<table aria-label="相对全量重算的准确率和速度对照">
						<thead>
							<tr>
								<th>轮次 · 措施</th>
								<th>准确率</th>
								<th>P95</th>
								<th>加速</th>
							</tr>
						</thead>
						{b.rows.map(
							([
								id,
								strategy,
								decision,
								count,
								acc,
								delta,
								lost,
								gained,
								invalid,
								empty,
								timeout,
								same,
								latency,
								speed,
								check,
							]) => {
								const baseline = check === "基线";
								const pending = check === "待核验";
								const c =
									check === "逐题一致"
										? "mint"
										: baseline
											? "blue"
											: check === "未达标" || check === "准确率下降"
												? "red"
												: "gold";
								const change = Number(delta);
								return (
									<tbody key={id} data-c={c}>
										<tr>
											<th scope="row">
												#{id} {strategy}
											</th>
											<td>
												<b>{acc}</b>
												<small>{count}</small>
											</td>
											<td>{latency}</td>
											<td>{speed}</td>
										</tr>
										<tr>
											<td colSpan={4}>
												<div className={s.qualityLine}>
													<span className={s.tag}>{check}</span>
													{!baseline && <span>{decision}</span>}
													{!pending && !baseline && (
														<>
															<strong>
																{change > 0 ? "+" : ""}
																{change.toFixed(2)} 个百分点
															</strong>
															<span>
																对→错 {lost} · 错→对 {gained}
															</span>
															<span>输出一致 {same}</span>
														</>
													)}
													{!pending && (
														<span>
															无效 {invalid} · 空答 {empty} · 超时 {timeout}
														</span>
													)}
												</div>
											</td>
										</tr>
									</tbody>
								);
							},
						)}
					</table>
				</div>
				<div className={s.foot}>
					与基线逐题比较。输出一致要求文本和生成 token
					均相同。准确率下降会单独标红；即使总分不变，也标记由对变错的题目。
				</div>
			</>
		);
	}
	if (b.kind === "table" && path.endsWith("progress.tsv") && b.rows[0]?.length === 8) {
		const [stage, count, total, clock, note, pilot, cards, trial] = b.rows[0];
		const n = (100 * Number(count)) / Number(total);
		return (
			<div className={s.live} data-c={String(note).includes("未新增") ? "gold" : "mint"}>
				<div className={s.top}>
					<b>
						{stage} · {count} / {total} 题
					</b>
					<b className={s.tag}>{n.toFixed(1)}%</b>
				</div>
				<div style={{ margin: "10px 0" }}>
					<Bar n={n} />
				</div>
				<div className={s.detail}>
					{clock} · {note}
				</div>
				<div className={s.gpus} style={{ margin: "10px 0" }}>
					{String(cards)
						.split(" | ")
						.map((card) => {
							const [gpu, num, qid] = card.split(" · ");
							return (
								<div key={gpu} className={s.record} data-c="blue">
									<b>
										{gpu} · {num}
									</b>
									<div className={s.detail}>最近写入 · 视频 / 题号　{qid}</div>
								</div>
							);
						})}
				</div>
				<div className={s.detail} title={String(trial)}>
					{pilot}
				</div>
			</div>
		);
	}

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
								<span>{Number(v) ? "已记录" : "尚未汇总"}</span>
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
							<span className={s.tag}>
								{kind === "执行中" && desc?.includes("GPU 评测") ? "GPU 实测" : kind}
							</span>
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
