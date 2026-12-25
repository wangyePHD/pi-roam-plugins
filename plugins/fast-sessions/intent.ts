import { budget, hoverMs } from "./policy.ts";

export const selector =
	'[data-coding-rail] :is([data-sidebar-session],[data-coding-item-of="session"],[data-coding-pinned-item]) a[data-coding-row][href]';
export function listen(warm: (id: string) => void) {
	const allow = budget();
	let timer: ReturnType<typeof setTimeout> | undefined;
	function stop() {
		clearTimeout(timer);
	}
	function change(e: PointerEvent | FocusEvent) {
		const row = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>(selector) : null;
		if (!row || (e.relatedTarget instanceof Node && row.contains(e.relatedTarget))) return;
		stop();
		if (e.type === "pointerout" || e.type === "focusout") return;
		const mouse = "pointerType" in e;
		if (mouse && (e.pointerType !== "mouse" || e.buttons !== 0)) return;
		const id = row.dataset.codingRow;
		if (!id || row.closest("[data-bulk-active],[data-lifted]")) return;
		timer = setTimeout(
			() => {
				if (
					document.hidden ||
					!row.isConnected ||
					row.dataset.codingRow !== id ||
					row.closest("[hidden],[inert],[data-bulk-active],[data-lifted]") ||
					row.getAttribute("aria-current") === "page"
				)
					return;
				if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
				if (row.matches(mouse ? ":hover" : ":focus-within") && allow(id, performance.now())) warm(id);
			},
			mouse ? hoverMs : 100,
		);
	}
	const events = ["pointerover", "pointerout", "focusin", "focusout"] as const;
	for (const event of events) document.addEventListener(event, change, true);
	document.addEventListener("pointerdown", stop, true);
	return () => {
		stop();
		for (const event of events) document.removeEventListener(event, change, true);
		document.removeEventListener("pointerdown", stop, true);
	};
}
