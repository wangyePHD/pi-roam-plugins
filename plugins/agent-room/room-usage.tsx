import { useEffect, useRef, useState } from "react";
import type { ChatEntry, RoomCall } from "./contract.ts";
import s from "./usage.module.css";

const phases: Record<string, string> = { plan: "规划", work: "执行", review: "审阅", final: "汇总" };
const fmt = (n: number) => n.toLocaleString("zh-CN");
function Turn({ calls }: { calls: readonly RoomCall[] }) {
	const costs = calls.filter(
		(call) => call.costUsd !== undefined && Number.isFinite(call.costUsd) && call.costUsd >= 0,
	);
	const cost = costs.reduce((sum, c) => sum + (c.costUsd ?? 0), 0);
	const cached = calls.filter((call) => call.cacheReadTokens !== undefined);
	const approx = calls.some((c) => c.estimated);
	const total = calls.reduce((sum, c) => sum + c.tokens, 0);
	return (
		<>
			<div className={s.line}>
				<strong>{calls.length} 次调用</strong>
				<strong>
					{approx ? "≈ " : ""}
					{fmt(total)} tokens
				</strong>
			</div>
			{cached.length > 0 && (
				<div className={s.line}>
					<span>其中缓存读取{cached.length !== calls.length ? "（部分上报）" : ""}</span>
					{fmt(cached.reduce((sum, c) => sum + (c.cacheReadTokens ?? 0), 0))}
				</div>
			)}
			<div className={s.line}>
				<span>费用{costs.length && costs.length !== calls.length ? "（部分上报）" : ""}</span>
				{!costs.length ? "未上报" : cost > 0 && cost < 0.00001 ? "< $0.00001" : `$${cost.toFixed(5)}`}
			</div>
			<div className={s.calls}>
				{calls.map((c, i) => (
					<div className={s.line} key={`${c.memberId}-${c.phase}-${i + 1}`}>
						<span>{phases[c.phase] ?? c.phase}</span>
						<b title={c.diagnostic ?? c.model}>
							{c.harness}
							{!c.ok ? " · 失败" : ""}
							{c.diagnostic && (
								<details>
									<summary>查看原因</summary>
									<small style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{c.diagnostic}</small>
								</details>
							)}
						</b>
						<span>
							{c.estimated ? "≈ " : ""}
							{fmt(c.tokens)}
						</span>
					</div>
				))}
			</div>
			<small>缓存读取计入总量，不等于全价输入。≈ 含估算；费用仅汇总执行器上报值。</small>
		</>
	);
}
export function RoomUsage({ chat, total }: { chat: readonly ChatEntry[]; total: number }) {
	const [open, setOpen] = useState(false);
	// Follow the newest turn unless the reader explicitly selected a historical one.
	const [history, setHistory] = useState<string>();
	const root = useRef<HTMLDivElement>(null);
	const turns = chat.filter((e) => e.kind === "user" && e.calls?.length).reverse();
	const index =
		history === undefined
			? 0
			: Math.max(
					0,
					turns.findIndex((turn) => turn.id === history),
				);
	const current = turns[index];
	useEffect(() => {
		if (!open) return;
		function dismiss(e: PointerEvent) {
			if (e.target instanceof Node && !root.current?.contains(e.target)) setOpen(false);
		}
		function close(e: KeyboardEvent) {
			if (e.key === "Escape") {
				e.preventDefault();
				setOpen(false);
			}
		}
		document.addEventListener("pointerdown", dismiss);
		document.addEventListener("keydown", close, true);
		return () => {
			document.removeEventListener("pointerdown", dismiss);
			document.removeEventListener("keydown", close, true);
		};
	}, [open]);
	if (!current) return total > 0 ? <span className={s.legacy}>≈ {total} tokens</span> : null;
	return (
		<div ref={root}>
			<button
				type="button"
				className={s.toggle}
				aria-expanded={open}
				aria-label="查看用量"
				title="当前成员累计用量 · 点击查看逐轮明细"
				onClick={() => {
					setHistory(undefined);
					setOpen(!open);
				}}
			>
				≈ {total} tokens
			</button>
			{open && (
				<section aria-label="用量明细" className={s.pop}>
					<div className={s.line}>
						<strong>{index === 0 ? "最近一轮" : "历史用量"}</strong>
						<span className={s.buttons}>
							<button
								type="button"
								disabled={index >= turns.length - 1}
								onClick={() => setHistory(turns[index + 1].id)}
							>
								上一轮
							</button>
							<button
								type="button"
								disabled={!index}
								onClick={() => setHistory(index === 1 ? undefined : turns[index - 1].id)}
							>
								下一轮
							</button>
						</span>
					</div>
					<p title={current.text}>{current.text}</p>
					<Turn key={current.id} calls={current.calls ?? []} />
				</section>
			)}
		</div>
	);
}
