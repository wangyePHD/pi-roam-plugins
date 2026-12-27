import { CHAT_SCOPE } from "./appearance.tsx";
import s from "./swarm.module.css";

// Pi's QueuedRow uses ordinary Message.Text. Only the committed UserRow gets
// data-transcript-agent-output. Keep the two phases and the native interaction targets separate.
const source = '[data-transcript-user="subagent"]';
export function reportsChanged(record: MutationRecord) {
	if (record.type === "attributes")
		return (
			record.attributeName === "data-pending" && record.target instanceof Element && record.target.matches(source)
		);
	if (!(record.target instanceof Element)) return false;
	// No subtree search on character or terminal updates. SwarmRuntime separately
	// observes additions and removals of full transcript rows.
	return (
		record.target.matches(`[data-row-key],${source}[data-pending]`) ||
		record.target.parentElement?.matches(`${source}[data-pending]`) === true
	);
}
type Report = { row: HTMLElement; name: string; note: string; pending: boolean };
type Fold = { toggle: HTMLButtonElement; rows: HTMLElement[]; key: string };
function paint(fold: Fold, open: boolean) {
	if (fold.toggle.getAttribute("aria-expanded") !== String(open))
		fold.toggle.setAttribute("aria-expanded", String(open));
	const state = open ? "open" : "folded";
	for (const row of fold.rows) if (row.dataset.tswyReport !== state) row.dataset.tswyReport = state;
}
function clear(fold: Fold) {
	fold.toggle.remove();
	for (const row of fold.rows) delete row.dataset.tswyReport;
}
function make() {
	const toggle = document.createElement("button");
	toggle.type = "button";
	toggle.className = s.summary;
	toggle.dataset.tswyReports = "";
	const fold: Fold = { toggle, rows: [], key: "" };
	toggle.onclick = () => {
		const open = toggle.getAttribute("aria-expanded") !== "true";
		if (!open && fold.rows.some((row) => row.contains(document.activeElement))) toggle.focus({ preventScroll: true });
		paint(fold, open);
	};
	return fold;
}
/** A compact disclosure above real rows. No clone or reparent of React content,
 * no storage of report text. A failure, a jump target or any intervening row breaks the run. */
export function reportGroups(locale: string, exceptions: string[]) {
	const zh = locale.startsWith("zh");
	const active = new Map<HTMLElement, Fold>();
	// SenderLine renders outcomes as localized text, not a status attribute.
	const affixes = exceptions.map((pattern) => pattern.split("\uE000"));
	const exceptional = (name: string) =>
		affixes.some(([left, right]) => right === undefined || (name.startsWith(left!) && name.endsWith(right)));
	const cleanup = () => {
		for (const value of active.values()) clear(value);
		active.clear();
	};
	function sync() {
		const groups = new Map<HTMLElement, Report[]>();
		let run: Report[] = [];
		const items: Report[] = [];
		for (const message of document.querySelectorAll<HTMLElement>(
			`${CHAT_SCOPE} [data-transcript] [data-row-key] > ${source}`,
		)) {
			const row = message.parentElement!;
			const pending = message.hasAttribute("data-pending");
			if (
				row.hasAttribute("data-reveal-entry") ||
				(!pending && !message.querySelector("[data-transcript-agent-output]")) ||
				message.querySelector("[data-transcript-actions],[data-transcript-drawn],img")
			)
				continue;
			const name = message.querySelector('[data-transcript-sender="subagent"]')?.textContent?.trim();
			if (!name || exceptional(name)) continue;
			const note = message.querySelector("[data-transcript-note]")?.textContent?.trim() ?? "";
			items.push({ row, name, note, pending });
		}
		// Only the last queued input of a same-sender, same-mode run has a note.
		for (let i = items.length - 2; i >= 0; i--) {
			const item = items[i]!,
				next = items[i + 1]!;
			if (
				item.pending &&
				!item.note &&
				next.pending &&
				item.row.nextElementSibling === next.row &&
				item.name === next.name
			)
				item.note = next.note;
		}
		for (const item of items) {
			const { row, note, pending } = item;
			const prev = run.at(-1);
			if (!prev || prev.row !== row.previousElementSibling || prev.pending !== pending || prev.note !== note)
				run = [];
			run.push(item);
			if (pending || run.length > 1) groups.set(run[0]!.row, run);
		}
		const expanded = new Set<HTMLElement>();
		for (const [head, fold] of active) {
			if (fold.toggle.getAttribute("aria-expanded") === "true") for (const row of fold.rows) expanded.add(row);
			const next = groups.get(head);
			if (!next || fold.toggle.parentElement !== head) {
				clear(fold);
				active.delete(head);
				continue;
			}
			const retained = new Set(next.map((item) => item.row));
			for (const row of fold.rows) if (!retained.has(row)) delete row.dataset.tswyReport;
		}
		for (const [head, group] of groups) {
			const existing = active.get(head);
			const fold = existing ?? make();
			const button = fold.toggle;
			const open = group.some(
				({ row }) =>
					expanded.has(row) ||
					(!existing && !!row.querySelector("[data-transcript-agent-output][data-expanded]")) ||
					(row.contains(document.activeElement) && document.activeElement !== button),
			);
			const count = group.length,
				note = group.at(-1)!.note;
			const caption = zh
				? `${count} 份${locale === "zh-Hant" ? "子代理報告" : "子智能体报告"}`
				: `${count} subagent report${count === 1 ? "" : "s"}`;
			const names =
				group
					.slice(0, 3)
					.map((m) => m.name)
					.join(" · ") + (count > 3 ? " …" : "");
			const key = JSON.stringify([caption, note, names]);
			if (fold.key !== key) {
				fold.key = key;
				button.dataset.tswyReports = String(count);
				const span = (cls: string, value: string) => {
					const el = document.createElement("span");
					el.className = cls;
					el.textContent = value;
					return el;
				};
				const arrow = span(s.arrow, "");
				arrow.setAttribute("aria-hidden", "true");
				button.setAttribute("aria-label", [caption, note, names].filter(Boolean).join(" · "));
				button.replaceChildren(
					arrow,
					span(s.caption, caption),
					...(note ? [span(s.status, note)] : []),
					span(s.names, names),
				);
			}
			if (!button.parentElement) head.prepend(button);
			fold.rows = group.map((member) => member.row);
			active.set(head, fold);
			paint(fold, open);
		}
	}
	return { sync, cleanup };
}
