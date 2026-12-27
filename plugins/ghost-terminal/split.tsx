import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useState } from "react";
import { words } from "./plugin.ts";

// Two real terminal surfaces share the host's flex row. Keep each side usable on narrow panes.
export function Divider({ view }: { view: HTMLElement }) {
	const { t } = useMessages(words);
	const [value, move] = useState(50);
	const [min, bound] = useState(30);
	useLayoutEffect(() => {
		const measure = () => {
			if (view.clientWidth) bound(Math.min(50, Math.max(20, Math.ceil(28800 / view.clientWidth))));
		};
		const obs = new ResizeObserver(measure);
		obs.observe(view);
		measure();
		return () => obs.disconnect();
	}, [view]);
	const clamp = (n: number) => Math.max(min, Math.min(100 - min, Math.round(n)));
	const now = clamp(value);
	useLayoutEffect(() => {
		view.style.setProperty("--ghost-fraction", String(now));
		return () => {
			view.style.removeProperty("--ghost-fraction");
		};
	}, [now, view]);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a keyboard-adjustable pane separator, not a thematic break
		<div
			data-ghost-divider=""
			role="separator"
			tabIndex={0}
			aria-orientation="vertical"
			aria-label={t("divider")}
			title={t("divider")}
			aria-valuemin={min}
			aria-valuemax={100 - min}
			aria-valuenow={now}
			onDoubleClick={() => move(50)}
			onKeyDown={(event) => {
				const target = (
					{ ArrowLeft: now - 3, ArrowRight: now + 3, Home: min, End: 100 - min, Enter: 50 } as Record<
						string,
						number
					>
				)[event.key];
				if (typeof target === "number") {
					event.preventDefault();
					event.stopPropagation();
					move(clamp(target));
				}
			}}
			onPointerDown={(e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.currentTarget.setPointerCapture(e.pointerId);
			}}
			onPointerMove={(e) => {
				if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
				const r = view.getBoundingClientRect();
				if (r.width) move(clamp((100 * (e.clientX - r.left)) / r.width));
			}}
		/>
	);
}
