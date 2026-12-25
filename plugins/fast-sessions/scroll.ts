import { selector } from "./intent.ts";

export type Chat = { session: string; conversation: string; answered: number };
type Mark = { anchor: string; offset: number; answered: number };
const key = (chat: Chat) => JSON.stringify([chat.session, chat.conversation]);
function scroller(id: string) {
	const found = Array.from(
		document.querySelectorAll<HTMLElement>("[data-coding-session] [data-transcript-scroller]"),
	).filter(
		(el) =>
			el.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession === id &&
			!el.closest("[data-coding-view],[data-pane-kept],[hidden],[inert]") &&
			el.clientHeight > 0,
	);
	const el = found[0];
	if (
		found.length > 1 ||
		el?.matches("[data-restoring],[data-scroll-wanted]") ||
		el?.querySelector("[data-reveal-entry]")
	)
		return null;
	return el;
}
function end(el: HTMLElement) {
	return el.hasAttribute("data-reversed") ? 0 : el.scrollHeight - el.clientHeight;
}
// Only remember a row which was actually visible. Never fetch pages or guess a pixel offset.
export class ScrollMarks {
	readonly saved = new Map<string, Mark>();
	take(chat: Chat) {
		const id = key(chat);
		this.saved.delete(id);
		const el = scroller(chat.session);
		if (!el || end(el) - el.scrollTop < 32) return;
		const box = el.getBoundingClientRect();
		const row = Array.from(el.querySelectorAll<HTMLElement>("[data-row-key][data-scroll-anchor]")).find((r) => {
			const b = r.getBoundingClientRect();
			return b.bottom > box.top && b.top < box.bottom;
		});
		const anchor = row?.dataset.scrollAnchor;
		if (!row || !anchor || !anchor.match(/^(entry:\d+$|run:)/)) return;
		this.saved.set(id, { anchor, offset: row.getBoundingClientRect().top - box.top, answered: chat.answered });
		if (this.saved.size > 32) this.saved.delete(this.saved.keys().next().value!);
	}
	put(chat: Chat) {
		const mark = this.saved.get(key(chat));
		if (!mark || mark.answered !== chat.answered) return true;
		const el = scroller(chat.session);
		if (!el) return el === null;
		// A new transcript follows the end. Never adjust an already positioned transcript.
		if (Math.abs(end(el) - el.scrollTop) > 1) return true;
		const row = Array.from(el.querySelectorAll<HTMLElement>("[data-row-key][data-scroll-anchor]")).find(
			(r) => r.dataset.scrollAnchor === mark.anchor,
		);
		if (row) {
			const delta = row.getBoundingClientRect().top - el.getBoundingClientRect().top - mark.offset;
			if (delta < -2 && delta >= el.clientHeight - el.scrollHeight - 1) el.scrollTop += delta;
		}
		return true;
	}
}
// The Chrome plugin owns traversal and reload. Only a new push following a plain rail click qualifies.
export function railScroll(marks: ScrollMarks, read: () => Chat | undefined) {
	const nav = window.navigation;
	if (!nav) return;
	let pending: { id: string; url: string; entry?: string } | undefined;
	let observer: MutationObserver | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	function stop() {
		pending = undefined;
		observer?.disconnect();
		clearTimeout(timer);
	}
	function click(e: MouseEvent) {
		stop();
		if (
			e.defaultPrevented ||
			e.button ||
			e.ctrlKey ||
			e.metaKey ||
			e.shiftKey ||
			e.altKey ||
			!(e.target instanceof Element)
		)
			return;
		const link = e.target.closest<HTMLAnchorElement>(selector);
		const id = link?.dataset.codingRow;
		if (
			!link ||
			!id ||
			link.closest("[data-lifted],[data-bulk-active]") ||
			link.getAttribute("aria-current") === "page"
		)
			return;
		const old = read();
		if (old && old.session !== id) marks.take(old);
		if (
			link
				.closest("[data-sidebar-session],[data-coding-item-of],[data-coding-pinned-item]")
				?.querySelector("[data-session-mark]") ||
			link.hash ||
			!marks.saved.size
		)
			return;
		pending = { id, url: link.href };
		timer = setTimeout(stop, 1500);
	}
	function attempt() {
		if (!pending?.entry || nav.currentEntry?.id !== pending.entry || document.hidden) return;
		const chat = read();
		if (!chat || chat.session !== pending.id) return;
		if (marks.put(chat)) stop();
	}
	function move(e: Event) {
		if (
			!pending ||
			pending.entry ||
			!("navigationType" in e) ||
			e.navigationType !== "push" ||
			nav.currentEntry?.url !== pending.url
		) {
			stop();
			return;
		}
		pending.entry = nav.currentEntry.id;
		observer = new MutationObserver(attempt);
		observer.observe(document.body, { childList: true, subtree: true });
		attempt();
	}
	const events = ["wheel", "touchstart", "pointerdown", "keydown", "visibilitychange"] as const;
	for (const event of events) document.addEventListener(event, stop, { capture: true, passive: true });
	document.addEventListener("click", click, true);
	nav.addEventListener("currententrychange", move);
	return {
		attempt,
		close() {
			stop();
			for (const event of events) document.removeEventListener(event, stop, true);
			document.removeEventListener("click", click, true);
			nav.removeEventListener("currententrychange", move);
		},
	};
}
