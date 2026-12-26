import { useState } from "react";
import s from "./overview.module.css";
import { timeline } from "./stats.ts";
import type { LibraryData } from "./types.ts";

const format = (n: number) => n.toLocaleString("zh-CN");
const hues = ["#829dea", "#cc9b66", "#78b39d", "#ae92cf", "#cc8787"];
type Props = {
	children?: import("react").ReactNode;
	data: LibraryData;
	rows: LibraryData["records"];
	globalCount: number;
	projects: { binding: string; name: string; n: number }[];
	go: (binding: string, day?: string) => void;
};
function strip(a: number, b: number) {
	return (
		<svg className={s.strip} width="100%" height="7" aria-hidden="true">
			<rect width="100%" height="7" fill="var(--soft)" />
			{a + b > 0 && (
				<>
					<rect width="100%" height="7" fill="var(--mint)" />
					<rect width={`${(100 * a) / (a + b)}%`} height="7" fill="var(--blue)" />
				</>
			)}
		</svg>
	);
}
export function Overview({ data, rows, globalCount, projects, go, children }: Props) {
	const [days, range] = useState<7 | 30>(7);
	const [hint, show] = useState("");
	const series = timeline(rows, days);
	const peak = Math.max(1, ...series.map((r) => r.n));
	const recent = series.reduce((n, x) => n + x.n, 0);
	const total = rows.length;
	const project = total - globalCount;
	const pct = total ? (project * 100) / total : 0;
	const u = data.totals;
	const latest = [...rows].sort((a, b) => b.updated - a.updated).slice(0, 3);
	return (
		<div className={s.dash}>
			{children}
			<div className={s.panels}>
				<section className={s.card}>
					<div className={s.line}>
						<h3>记忆构成</h3>
						<small>使用中</small>
					</div>
					<div className={s.composition}>
						<button
							type="button"
							className={s.donut}
							aria-label={`查看全部 ${total} 条使用中记忆`}
							onClick={() => go("*")}
						>
							<svg viewBox="0 0 110 110" aria-hidden="true">
								<circle
									cx="55"
									cy="55"
									r="48"
									fill="none"
									stroke={total ? "var(--mint)" : "var(--soft)"}
									strokeWidth="10"
								/>
								<circle
									cx="55"
									cy="55"
									r="48"
									pathLength="100"
									fill="none"
									stroke="var(--blue)"
									strokeWidth="10"
									strokeDasharray={`${pct} 100`}
									transform="rotate(-90 55 55)"
								/>
							</svg>
							<strong>{format(total)}</strong>
							<small>条记忆</small>
						</button>
						<div className={s.legend}>
							{[
								["项目", project, "+"],
								["全局", globalCount, ""],
							].map(([label, n, id]) => (
								<button
									key={id}
									type="button"
									aria-label={`查看${label}记忆 ${n} 条`}
									onClick={() => go(String(id))}
								>
									<i data-mint={!id} />
									{label}
									<b>{n}</b>
									<small>{total ? `${Math.round((Number(n) * 100) / total)}%` : "—"}</small>
								</button>
							))}
						</div>
					</div>
				</section>
				<section className={s.card}>
					<div className={s.line}>
						<h3>近期更新</h3>
						<div className={s.ranges}>
							{([7, 30] as const).map((n) => (
								<button
									key={n}
									type="button"
									aria-pressed={days === n}
									onClick={() => {
										show("");
										range(n);
									}}
								>
									{n} 天
								</button>
							))}
						</div>
					</div>
					<div className={s.caption}>{hint || `近 ${days} 天更新 ${recent} 条`}</div>
					<fieldset className={s.days} aria-label="按当前记忆最后更新时间分布">
						{series.map(({ key, label, n }, i) => {
							const tip = `${key} · ${n} 条`;
							const h = Math.max(2, ((days === 7 ? 50 : 64) * n) / peak);
							return (
								<button
									key={key}
									type="button"
									aria-label={tip}
									aria-disabled={!n}
									tabIndex={n ? 0 : -1}
									onClick={() => {
										if (n) go("*", key);
									}}
									onMouseEnter={() => show(tip)}
									onMouseLeave={() => show("")}
									onFocus={() => show(tip)}
									onBlur={() => show("")}
								>
									<svg height="68" width="100%" aria-hidden="true">
										<rect x="10%" y="67" width="80%" height="1" fill="var(--line)" />
										{n > 0 && <rect x="10%" width="80%" y={68 - h} height={h} rx="2" fill="currentColor" />}
										{days === 7 && n > 0 && (
											<text x="50%" y={64 - h} textAnchor="middle" fontSize="10" fill="var(--muted)">
												{n}
											</text>
										)}
									</svg>
									<small>
										{(days === 7 ? i % 2 === 0 : i === 0 || i === 14 || i === 29)
											? i === days - 1
												? "今天"
												: label
											: ""}
									</small>
								</button>
							);
						})}
					</fieldset>
				</section>
				<section className={s.card}>
					<div className={s.line}>
						<h3>项目分布</h3>
						<small>{projects.length} 个项目</small>
					</div>
					<div className={s.ranking}>
						{projects.length === 0 && <small>关联项目后显示各项目记忆数量</small>}
						{projects.map(({ binding, name, n }, i) => (
							<button
								type="button"
								key={binding}
								title={name}
								aria-label={`查看项目 ${name} 的 ${n} 条记忆`}
								onClick={() => go(binding)}
							>
								<span>{name}</span>
								<svg width="100%" height="7" aria-hidden="true">
									<rect width="100%" height="7" rx="3.5" fill="var(--soft)" />
									<rect
										width={`${(100 * n) / Math.max(1, projects[0].n)}%`}
										height="7"
										rx="3.5"
										fill={hues[i % 5]}
									/>
								</svg>
								<b>{n}</b>
							</button>
						))}
					</div>
				</section>
				<section className={s.card}>
					<div className={s.line}>
						<h3>模型用量</h3>
						<small>本机项目累计</small>
					</div>
					{u ? (
						<div className={s.usage}>
							<div className={s.line}>
								<span>记忆注入</span>
								<small>估算 {format(u.estimated)} Token</small>
							</div>
							{strip(u.injections, u.skipped)}
							<div className={s.line}>
								<small>注入 {format(u.injections)} 次</small>
								<small>跳过 {format(u.skipped)} 次</small>
							</div>
							<div className={s.line}>
								<span>本地摘要</span>
								<small>
									{u.batches} 批 · {u.failures} 次失败
								</small>
							</div>
							{strip(u.prompt, u.output)}
							<div className={s.line}>
								<small>输入 {format(u.prompt)} Token</small>
								<small>输出 {format(u.output)} Token</small>
							</div>
						</div>
					) : (
						<small>本机尚无用量记录</small>
					)}
				</section>
			</div>
			<div className={s.line}>
				<h3>最近更新</h3>
				<button type="button" onClick={() => go("*")}>
					查看全部 ›
				</button>
			</div>
			{!latest.length && <small>暂无使用中的记忆，可以从右上角新增。</small>}
			{latest.map((r) => (
				<button key={r.id} type="button" className={s.latest} onClick={() => go(r.binding)}>
					<span>{r.text}</span>
					<small>{projects.find((p) => p.binding === r.binding)?.name ?? "全局"}</small>
				</button>
			))}
			<div className={s.note}>按使用中记忆的最后更新时间统计，归档和会话临时记忆不计入。</div>
		</div>
	);
}
