import { checkValue, collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { TerminalId } from "@earendil-works/pi-roam/v1/terminals";
import { createPortal, useMessages, useNarrowViewport, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import {
	type ComposerButtonProps,
	composerPart,
	type SessionPart,
	type SessionPartProps,
	SessionParts,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { font, p, words } from "./plugin.ts";
import { Divider } from "./split.tsx";
import "./terminal.css";

export default defineFacet((_host, self) => {
	collect(self, Translations, words.translations);
	// A session-scoped anchor. No UI is added to the composer itself.
	composerPart(self, { slot: "footer", part: p.id("dock"), component: Anchor });
});

const paneId = `side:${TerminalsPane.part}`;
type Entry = Extract<SessionPart, { slot: "side" }>;
const owned = new WeakSet<HTMLElement>();
function Anchor({ where: { session, conversation } }: ComposerButtonProps) {
	const tabs = useSessionTabs();
	const part = useRegistry(SessionParts)?.find(
		(item): item is Entry => item.slot === "side" && item.part === TerminalsPane.part,
	);
	const marker = useRef<HTMLSpanElement>(null);
	const [dock, setDock] = useState<HTMLElement | null>(null);
	const area = tabs?.area;
	const open = !useNarrowViewport() && tabs?.views.some((v) => v.pane === paneId);
	useLayoutEffect(() => {
		if (!area || !open || !session || !conversation) return;
		let current: HTMLElement | null = null;
		// Watch for the list while Pi is loading. Once attached, observe only direct
		// removals along its ancestor chain. VT output never triggers a scan.
		const find = () => {
			const root = area.current;
			if (!root || !marker.current || !root.contains(marker.current)) return;
			if (current && root.contains(current)) return;
			observer.disconnect();
			if (current) {
				owned.delete(current);
				current = null;
				setDock(null);
			}
			const body = root.querySelector<HTMLElement>(`[data-coding-view="${paneId}"]`);
			const list = body?.querySelector<HTMLElement>(
				`:scope > [data-terminals-pane]:not([data-narrow]) [data-terminals-list]`,
			);
			if (!list) {
				observer.observe(body ?? root, { childList: true, subtree: true });
				return;
			}
			if (owned.has(list)) return;
			owned.add(list);
			current = list;
			setDock(list);
			for (let node = list.parentElement; node; node = node.parentElement) {
				observer.observe(node, { childList: true });
				if (node === root) break;
			}
		};
		const observer = new MutationObserver(find);
		const frame = requestAnimationFrame(find);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			if (current) owned.delete(current);
			setDock(null);
		};
	}, [open, area, session, conversation]);
	if (!open || !session || !conversation || !part) return null;
	return (
		<>
			<span hidden ref={marker} />
			{dock && <Dock key={session} list={dock} part={part} session={session} conversation={conversation} />}
		</>
	);
}

// Only public window identifiers from Pi's own picker; never shell input, captions or output.
function windows(list: HTMLElement, reveal = true) {
	const items = Array.from(list.querySelectorAll<HTMLElement>("[data-terminals-item]"));
	const current = items.find((el) => el.hasAttribute("data-current"));
	if (reveal && current && list.clientWidth) {
		const strip = current.parentElement;
		if (strip) {
			const a = strip.getBoundingClientRect();
			const b = current.getBoundingClientRect();
			if (b.left < a.left) strip.scrollLeft += b.left - a.left;
			else if (b.right > a.right) strip.scrollLeft += b.right - a.right;
		}
	}
	return {
		current: current?.dataset.terminalsItem,
		ids: items
			.sort(
				(a, b) => Number(a.hasAttribute("data-terminals-ended")) - Number(b.hasAttribute("data-terminals-ended")),
			)
			.map((el) => el.dataset.terminalsItem)
			.filter((id): id is TerminalId => !!id && checkValue(TerminalId, id) === undefined),
	};
}
function observeList(list: HTMLElement, fn: () => void) {
	const obs = new MutationObserver(fn);
	obs.observe(list, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["data-current", "data-terminals-ended"],
	});
	// Vertical wheels navigate overflowing tabs only, never terminal output.
	const wheel = (event: WheelEvent) => {
		const strip = list.querySelector<HTMLElement>('[role="tree"]');
		if (
			!strip ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey ||
			event.deltaX ||
			strip.scrollWidth <= strip.clientWidth
		)
			return;
		event.preventDefault();
		strip.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
	};
	list.addEventListener("wheel", wheel, { passive: false });
	const sizes = new ResizeObserver(fn);
	sizes.observe(list);
	fn();
	return () => {
		list.removeEventListener("wheel", wheel);
		sizes.disconnect();
		obs.disconnect();
	};
}
function Dock({ list, part, session, conversation }: SessionPartProps & { list: HTMLElement; part: Entry }) {
	const { t } = useMessages(words);
	const [size, change] = usePageSlot(font);
	const view = list.closest<HTMLElement>("[data-coding-view]");
	const [wide, layout] = useState(false);
	const [footer, place] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const pane = list.closest("[data-terminals-pane]");
		if (!pane) return;
		const find = () => place(pane.querySelector<HTMLElement>(":scope > [data-terminals-footer]"));
		const obs = new MutationObserver(find);
		obs.observe(pane, { childList: true });
		find();
		return () => obs.disconnect();
	}, [list]);
	const [info, update] = useState(() => windows(list, false));
	const [choice, select] = useState<TerminalId>();
	const first = info.ids.find((id) => id !== info.current);
	const right = choice && wide && first && info.ids.includes(choice) && choice !== info.current ? choice : undefined;
	useLayoutEffect(
		() =>
			observeList(list, () => {
				const next = windows(list);
				update((old) => (old.current === next.current && old.ids.join("/") === next.ids.join("/") ? old : next));
			}),
		[list],
	);
	useLayoutEffect(() => {
		if (!view) return;
		const observer = new ResizeObserver(() => {
			if (view.clientWidth) layout(view.clientWidth >= 600);
		});
		observer.observe(view);
		return () => observer.disconnect();
	}, [view]);
	useLayoutEffect(() => {
		if (choice && !right) select(wide ? first : undefined);
	}, [choice, right, first, wide]);
	useLayoutEffect(() => {
		if (!view) return;
		view.style.setProperty("--ghost-size", `${size}px`);
		return () => {
			view.style.removeProperty("--ghost-size");
		};
	}, [size, view]);
	if (!view) return null;
	const toggle = right ? t("join") : first ? t("split") : t("more");
	return (
		<>
			{footer &&
				createPortal(
					<div data-ghost-tools="">
						<button
							type="button"
							title={t("smaller")}
							aria-label={t("smaller")}
							data-ghost-minus=""
							disabled={size <= 11}
							onClick={() => change(size - 1)}
						>
							−
						</button>
						<button
							type="button"
							title={t("reset")}
							aria-label={`${size} px · ${t("reset")}`}
							data-ghost-reset=""
							onClick={() => change(14)}
						>
							{size}px
						</button>
						<button
							type="button"
							title={t("larger")}
							aria-label={t("larger")}
							data-ghost-plus=""
							disabled={size >= 22}
							onClick={() => change(size + 1)}
						>
							+
						</button>
					</div>,
					footer,
				)}
			{wide &&
				createPortal(
					<div data-ghost-tools="">
						<button
							type="button"
							title={toggle}
							aria-label={toggle}
							aria-pressed={!!right}
							aria-disabled={!first}
							data-ghost-split=""
							onClick={() => select(right ? undefined : first)}
						>
							<svg
								width="17"
								height="17"
								viewBox="0 0 20 20"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.6"
								aria-hidden="true"
							>
								<rect x="2" y="3.5" width="16" height="13" rx="2.5" />
								<path d="M10 4v12" />
							</svg>
						</button>
					</div>,
					list,
				)}
			{right &&
				createPortal(
					<>
						<Divider view={view} />
						<Second
							part={part}
							session={session}
							conversation={conversation}
							selected={right}
							pick={select}
							blocked={info.current}
						/>
					</>,
					view,
				)}
		</>
	);
}

// Host the registered Pi side entry with its own in-memory route. Never open or kill a PTY on split/merge.
function Second({
	part,
	session,
	conversation,
	selected,
	pick,
	blocked,
}: SessionPartProps & {
	part: Entry;
	selected: TerminalId;
	pick: (id: TerminalId | undefined) => void;
	blocked?: string | undefined;
}) {
	const { t } = useMessages(words);
	const root = useRef<HTMLElement>(null);
	const piece = useMemo(() => part.pieceOf(selected), [part, selected]);
	useLayoutEffect(() => {
		const box = root.current;
		if (!box) return;
		let stop: (() => void) | undefined;
		const attach = () => {
			const list = box.querySelector<HTMLElement>("[data-terminals-list]");
			if (!list) return;
			observer.disconnect();
			stop = observeList(list, () => windows(list));
		};
		const observer = new MutationObserver(attach);
		observer.observe(box, { childList: true, subtree: true });
		attach();
		return () => {
			observer.disconnect();
			stop?.();
		};
	}, []);
	return (
		<section ref={root} data-ghost-second="" aria-label={t("right")} tabIndex={-1}>
			<part.component
				session={session}
				conversation={conversation}
				piece={piece}
				onPiece={(next) => {
					const id = next[0];
					if (!id) pick(undefined);
					else if (id === blocked)
						root.current?.parentElement
							?.querySelector<HTMLElement>(
								":scope > [data-terminals-pane] [data-terminal-input]:not([readonly])",
							)
							?.focus({ preventScroll: true });
					else if (checkValue(TerminalId, id) === undefined) pick(id as TerminalId);
				}}
			/>
		</section>
	);
}
