import { Tooltip } from "@earendil-works/elanor-react";
import type { Mode } from "./contract.ts";
import s from "./hub.module.css";

const paths = {
	direct: "M21 3 3 10l7.5 3.5L14 21l7-18Zm0 0L10.5 13.5",
	self: "M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-6 3v-4a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3Z M8 9h8 M8 13h5",
	smart: "M10 4c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8Z M19 2v6 M16 5h6 M19 16v5 M16.5 18.5h5",
	hub: "M9 6a3 3 0 1 1 6 0 3 3 0 1 1-6 0M2 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0M16 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0M10.5 9l-4 6m7-6 4 6M8 18h8",
	search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5",
	arrow: "M12 20V4 M5 11l7-7 7 7",
	right: "m9 6 6 6-6 6",
	check: "m5 12 4.3 4.3L19 6.8",
	close: "M6 6l12 12 M18 6 6 18",
	dots: "M5 12h.1M12 12h.1M19 12h.1",
	group: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6ZM3 10h18",
	queue: "M4 6h16M4 12h12M4 18h8",
	steer: "M14 2 4 14h7l-1 8 10-13h-7l1-7Z",
	history: "M3 11a9 9 0 1 1 2.2 7M3 5v6h6M12 7v5l3 2",
};
export function Icon({ kind, size = 16 }: { kind: keyof typeof paths; size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth={kind === "dots" ? 3 : 1.75}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={paths[kind]} />
		</svg>
	);
}
const modes = { direct: "直接派发", self: "本会话", smart: "智能总控" } as const;
export const descriptions = {
	direct: "直接发给指定会话，不调用总控模型。",
	self: "只发到当前会话，不转给其他会话。",
	smart: "AI 分派任务并汇总回复，额外消耗 Token。",
} as const;
export function Modes({ mode, choose }: { mode: Mode; choose: (mode: Mode) => void }) {
	return (
		<fieldset className={s.modes} aria-label="发送模式">
			{(Object.keys(modes) as Mode[]).map((k) => (
				<Tooltip.Root key={k}>
					<Tooltip.Trigger
						delay={200}
						closeDelay={40}
						render={
							<button
								type="button"
								className={s.mode}
								data-mode={k}
								aria-pressed={k === mode}
								aria-description={descriptions[k]}
								onClick={() => choose(k)}
							>
								<Icon kind={k} />
								{modes[k]}
							</button>
						}
					/>
					<Tooltip.Portal>
						<Tooltip.Positioner side="top" sideOffset={9}>
							<Tooltip.Popup role="tooltip" className={s.tip} data-hub-tip={k}>
								{descriptions[k]}
							</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			))}
		</fieldset>
	);
}
export function Welcome({
	mode,
	n,
	available,
	ready,
	fill,
}: {
	mode: Mode;
	n: number;
	available: number;
	ready: boolean;
	fill: (text: string) => void;
}) {
	const title =
		mode === "self"
			? "与本会话对话"
			: mode === "smart"
				? "交给总控来协调"
				: !available
					? "还没有其他会话"
					: n
						? `已选中 ${n} 个会话`
						: "今天想派发什么任务？";
	const hint =
		mode === "self"
			? "消息只发到这里，不会打扰其他会话。"
			: mode === "smart"
				? "说出目标，预览后由总控安排分工。"
				: !available
					? "在这个项目里新建普通会话，就可以在这里分配任务。"
					: n
						? "输入任务后，回复会集中显示在这里。"
						: "选择上方会话，或在输入框用 @ 指定会话。";
	const samples =
		mode === "smart"
			? ["分配下一阶段任务", "汇总各会话进展"]
			: mode === "self"
				? ["梳理当前思路", "列出下一步计划"]
				: ["汇报当前进展", "列出待解决的问题"];
	return (
		<div className={s.empty}>
			<div className={s.art} aria-hidden="true">
				<svg
					aria-hidden="true"
					viewBox="0 0 178 76"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.3"
					strokeLinecap="round"
				>
					<path
						d="M25 49C55 49 49 34 73 34M104 34C128 34 121 19 152 19M104 34C130 34 121 58 145 58"
						strokeDasharray="3 4"
					/>
					<circle cx="21" cy="49" r="4" />
					<circle cx="157" cy="19" r="4" />
					<circle cx="150" cy="58" r="4" />
				</svg>
				<div className={s.symbol}>
					<Icon size={28} kind={mode === "direct" ? "hub" : mode} />
				</div>
			</div>
			<h2>{title}</h2>
			<p>{hint}</p>
			{ready && (available > 0 || mode === "self") && (
				<div className={s.examples}>
					{samples.map((sample) => (
						<button key={sample} type="button" onClick={() => fill(sample)}>
							{sample}
							<Icon kind="arrow" size={13} />
						</button>
					))}
				</div>
			)}
		</div>
	);
}
