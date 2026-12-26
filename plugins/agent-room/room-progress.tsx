import { createContext, memo, useContext, useEffect, useRef, useState } from "react";
import type { RoomMember } from "./contract.ts";
import s from "./progress.module.css";

type Signal = NonNullable<RoomMember["activity"]>;
// Keep fast stream updates below the memoized transcript and out of historical cards.
export const ActivityContext = createContext<ReadonlyMap<string, Signal>>(new Map());
type Phase = "plan" | "work" | "review" | "final";
const labels = {
	start: "等待模型响应",
	think: "分析中",
	compose: "撰写回复",
	search: "检索资料",
	read: "读取资料",
	edit: "编辑文件",
	shell: "执行命令",
	tool: "调用工具",
	result: "处理返回结果",
	retry: "等待重连",
};
const thinking = { plan: "分析需求", work: "分析任务", review: "核对证据", final: "复核结论" };
const writing = { plan: "生成方案", work: "撰写回复", review: "撰写审阅意见", final: "整理结论" };
function Elapsed({ since }: { since: number }) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	const seconds = Math.max(0, Math.floor((now - since) / 1000));
	return (
		<span aria-hidden="true" className={s.elapsed}>
			{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
		</span>
	);
}
// A keyed pair slides through a single-line mask; the old line never enters the accessibility tree.
const Ticker = memo(function Ticker({ label }: { label: string }) {
	const last = useRef(label);
	const previous = last.current;
	useEffect(() => {
		last.current = label;
	}, [label]);
	return (
		<span className={s.window} aria-live="polite" aria-atomic="true">
			<span className={s.reel} key={label}>
				{previous !== label && <span aria-hidden="true">{previous}</span>}
				<span>{label}</span>
			</span>
		</span>
	);
});
export function Progress({
	id,
	phase = "work",
	name,
	compact = false,
}: {
	id: string;
	phase?: Phase;
	name: string;
	compact?: boolean;
}) {
	const signal = useContext(ActivityContext).get(id);
	const kind = signal?.kind ?? "start";
	const text = kind === "think" ? thinking[phase] : kind === "compose" ? writing[phase] : labels[kind];
	const label =
		signal?.tools && ["search", "read", "edit", "shell", "tool"].includes(kind)
			? `${text} · 第 ${signal.tools} 次工具调用`
			: text;
	return (
		<div className={s.progress} data-activity={kind} data-compact={compact}>
			<div className={s.line} title={label}>
				<Ticker label={label} />
				{signal?.since && !compact && <Elapsed since={signal.since} />}
			</div>
			<div className={s.track} role="progressbar" aria-label={`${name} · 运行中`} aria-valuetext={label}>
				<i />
			</div>
		</div>
	);
}
export function MiniBar() {
	return (
		<span className={s.mini} aria-hidden="true">
			<i />
		</span>
	);
}
