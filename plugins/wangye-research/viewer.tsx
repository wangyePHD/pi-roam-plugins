import { createContext, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { bind } from "./gestures.ts";
import css from "./viewer.module.css";
import type { Frame } from "./zoom.ts";

export const ReadingKey = createContext("");
export function Viewer({
	children,
	title,
	kind = "chart",
	onRest,
	extra,
	suffix = "",
}: {
	children: ReactNode;
	title: string;
	kind?: "chart" | "matrix" | "pdf" | "image";
	onRest?: (frame: Frame) => void;
	extra?: ReactNode;
	suffix?: string;
}) {
	const key = useContext(ReadingKey) + suffix;
	const root = useRef<HTMLDivElement>(null),
		view = useRef<HTMLDivElement>(null),
		layer = useRef<HTMLDivElement>(null);
	const api = useRef<ReturnType<typeof bind> | null>(null);
	const [value, report] = useState(100),
		[full, expand] = useState(false);
	useLayoutEffect(() => {
		if (!view.current || !layer.current) return;
		const binding = bind(view.current, layer.current, key, report, (f) => onRest?.(f));
		api.current = binding;
		return () => {
			binding.destroy();
			api.current = null;
		};
	}, [key, onRest]);
	useLayoutEffect(() => {
		const el = root.current;
		if (!full || !el) return;
		if (el.showPopover) {
			el.setAttribute("popover", "manual");
			try {
				el.showPopover();
			} catch {
				el.removeAttribute("popover");
			}
		}
		const exitOnEscape = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopImmediatePropagation();
				expand(false);
			}
		};
		window.addEventListener("keydown", exitOnEscape, true);
		return () => {
			window.removeEventListener("keydown", exitOnEscape, true);
			if (el.hasAttribute("popover")) {
				el.hidePopover?.();
				el.removeAttribute("popover");
			}
		};
	}, [full]);
	function action(name: string | number) {
		api.current?.command(name);
	}
	return (
		<div ref={root} className={css.reader} data-expanded={full} data-reader={kind}>
			<div
				className={css.viewport}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard canvas for zoom and arrow keys
				tabIndex={0}
				role="application"
				aria-label={`${title}，双指或 Ctrl 加滚轮缩放，双击放大或复位`}
				ref={view}
			>
				<div className={css.layer} ref={layer}>
					{children}
				</div>
			</div>
			<div className={css.dock}>
				{extra}
				<div className={css.controls}>
					<button
						type="button"
						aria-label="缩小"
						title="缩小 (−)"
						disabled={value <= 25}
						onClick={() => action("out")}
					>
						−
					</button>
					<button
						type="button"
						className={css.percent}
						aria-label={`缩放 ${value}%，复位`}
						title="复位 (0)"
						onClick={() => action("fit")}
					>
						{value}%
					</button>
					<button
						type="button"
						aria-label="放大"
						title="放大 (+)"
						disabled={value >= 1600}
						onClick={() => action("in")}
					>
						＋
					</button>
					<input
						type="range"
						min={-2}
						max={4}
						step="any"
						aria-label="缩放比例"
						aria-valuetext={`${value}%`}
						value={Math.log2(value / 100)}
						onChange={(e) => action(2 ** e.currentTarget.valueAsNumber)}
					/>
					<button type="button" onClick={() => action("fit")} title="适应页面">
						适应
					</button>
					<button type="button" onClick={() => action("width")} title="适应宽度">
						宽度
					</button>
					<button type="button" aria-pressed={full} onClick={() => expand(!full)}>
						{full ? "退出全屏" : "全屏"}
					</button>
				</div>
			</div>
		</div>
	);
}
