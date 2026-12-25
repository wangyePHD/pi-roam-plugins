import { useLayoutEffect, useRef } from "react";

// All visible timers (preview, parent sessions and children) share one second hand.
// Each label measures wall time from the worker's start, never from a mount or a tick count.
const subscribers = new Set<(now: number) => void>();
let timer: number | undefined;
function tick() {
	const now = Date.now();
	for (const paint of subscribers) paint(now);
}
function sync() {
	window.clearInterval(timer);
	timer = undefined;
	if (subscribers.size && !document.hidden) {
		tick();
		timer = window.setInterval(tick, 1000);
	}
}
export function elapsed(ms: number, clock = false) {
	const seconds = Math.floor(Math.max(0, ms) / 1000),
		minutes = Math.floor(seconds / 60),
		hours = Math.floor(minutes / 60);
	if (clock) {
		const rest = [minutes % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
		return hours ? `${hours}:${rest}` : rest;
	}
	if (hours) return `${hours}h ${minutes % 60}m`;
	return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
export function Elapsed({ start, clock = false }: { start: number; clock?: boolean }) {
	const ref = useRef<HTMLTimeElement>(null);
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node) return;
		const paint = (now: number) => {
			const next = elapsed(now - start, clock);
			if (node.textContent !== next) node.textContent = next;
		};
		subscribers.add(paint);
		paint(Date.now());
		if (subscribers.size === 1) {
			document.addEventListener("visibilitychange", sync);
			sync();
		}
		return () => {
			subscribers.delete(paint);
			if (!subscribers.size) {
				document.removeEventListener("visibilitychange", sync);
				sync();
			}
		};
	}, [start, clock]);
	return start > 0 ? <time data-run-start={start} ref={ref} /> : null;
}
