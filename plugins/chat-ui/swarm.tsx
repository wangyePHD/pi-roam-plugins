import { messages } from "@earendil-works/pi-roam/v1/transcript";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { CHAT_SCOPE } from "./appearance.tsx";
import { reportGroups, reportsChanged } from "./reports.ts";
import s from "./swarm.module.css";

const cardSelector = ':is([data-transcript-shown],[data-transcript-call])[data-status="done"] > [data-subagent-card]';
type Member = { row: HTMLElement; card: HTMLElement; name: string; target: HTMLButtonElement | null };
function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = "") {
	const el = document.createElement(tag);
	el.className = cls;
	el.textContent = text;
	return el;
}
function icon(path: string) {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	const line = document.createElementNS(svg.namespaceURI, "path");
	line.setAttribute("d", path);
	svg.append(line);
	return svg;
}
function describe(names: string[]) {
	const first = names[0],
		last = names[names.length - 1];
	const prefix = first.replace(/\d+$/, "");
	if (
		prefix &&
		names.every(
			(n, i) =>
				n.startsWith(prefix) &&
				/^\d+$/.test(n.slice(prefix.length)) &&
				Number(n.slice(prefix.length)) === Number(first.slice(prefix.length)) + i,
		)
	)
		return `${first} – ${last.slice(prefix.length)}`;
	return names.slice(0, 3).join(" · ") + (names.length > 3 ? " …" : "");
}
function build(members: Member[], open: boolean) {
	const box = element("details", s.group);
	box.dataset.tswySwarm = "";
	box.open = open;
	const title = element("summary", s.title);
	const names = members.map((m) => m.name);
	const zh = document.documentElement.lang.toLowerCase().startsWith("zh");
	title.append(
		icon(
			"M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 7.7 M18 14a4 4 0 0 1 4 4v2",
		),
		element("span", s.caption, zh ? `已启动 ${names.length} 个子智能体` : `Started ${names.length} subagents`),
		element("span", s.preview, describe(names)),
		icon("m9 6 6 6-6 6"),
	);
	const grid = element("div", s.grid);
	for (const [i, m] of members.entries()) {
		const item = element("button", s.member);
		item.type = "button";
		item.disabled = !m.target;
		item.title = m.name;
		item.setAttribute("aria-label", m.target?.getAttribute("aria-label") || m.name);
		const index = element("span", s.index, String(i + 1).padStart(2, "0"));
		index.setAttribute("aria-hidden", "true");
		item.append(index, element("span", s.label, m.name), icon("M6 18 18 6 M6 6h12v12"));
		item.onclick = () => {
			if (m.target?.isConnected) m.target.click();
		};
		grid.append(item);
	}
	box.append(title, grid);
	return box;
}
// Keep React's rows and native handlers intact. Fold successful launches and report rows separately.
export function SwarmRuntime() {
	const { t, locale } = useMessages(messages);
	const failed = t("subagentFailed", "\uE000"),
		stopped = t("subagentStopped", "\uE000");
	useEffect(() => {
		const reports = reportGroups(locale ?? document.documentElement.lang, [failed, stopped]);
		const active = new Map<HTMLElement, { box: HTMLDetailsElement; members: Member[] }>();
		let frame = 0;
		const clean = (key: HTMLElement) => {
			const old = active.get(key);
			if (!old) return;
			old.box.remove();
			for (const m of old.members) m.row.removeAttribute("data-tswy-fold");
			active.delete(key);
		};
		function sync() {
			frame = 0;
			reports.sync();
			const groups = new Map<HTMLElement, Member[]>();
			let batch: Member[] = [];
			for (const card of document.querySelectorAll<HTMLElement>(
				`${CHAT_SCOPE} [data-transcript] [data-row-key] ${cardSelector}`,
			)) {
				const row = card.closest<HTMLElement>("[data-row-key]");
				if (
					!row ||
					card.parentElement?.parentElement !== row ||
					row.hasAttribute("data-reveal-entry") ||
					row.querySelector(
						":scope > :not([data-transcript-shown],[data-transcript-call],[data-tswy-swarm],[aria-hidden])",
					)
				)
					continue;
				const target =
					card.querySelector<HTMLButtonElement>("[data-subagent-card-open]") ??
					card.querySelector<HTMLButtonElement>("button");
				const name = card.dataset.subagentCard;
				if (!name) continue;
				if (batch.at(-1)?.row !== row.previousElementSibling) batch = [];
				batch.push({ card, row, target, name });
				if (batch.length === 2) groups.set(batch[0].row, batch);
			}
			const rebuild = new Map<HTMLElement, boolean>();
			for (const [key, old] of active) {
				const next = groups.get(key);
				if (
					next &&
					old.box.parentElement === key &&
					next.length === old.members.length &&
					next.every(
						(m, i) =>
							m.card === old.members[i].card &&
							m.name === old.members[i].name &&
							m.target === old.members[i].target,
					)
				)
					continue;
				rebuild.set(key, old.box.open);
				clean(key);
			}
			for (const [key, members] of groups) {
				if (active.has(key)) continue;
				const box = build(members, rebuild.get(key) ?? false);
				key.append(box);
				members.forEach(({ row }, i) => {
					row.dataset.tswyFold = i ? "tail" : "head";
				});
				active.set(key, { members, box });
			}
		}
		const observer = new MutationObserver((records) => {
			if (frame) return;
			for (const r of records) {
				if (
					reportsChanged(r) ||
					(r.type === "attributes" && r.attributeName !== "data-pending") ||
					[...r.addedNodes, ...r.removedNodes].some(
						(n) =>
							n instanceof Element &&
							(n.matches("[data-subagent-card],[data-row-key],[data-subagent-card-open]") ||
								n.querySelector(
									'[data-subagent-card],[data-tswy-swarm],[data-transcript-user="subagent"],[data-tswy-reports]',
								) ||
								n.closest("[data-subagent-card]")),
					)
				) {
					frame = requestAnimationFrame(sync);
					break;
				}
			}
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["data-subagent-card", "data-reveal-entry", "data-status", "data-pending"],
		});
		sync();
		return () => {
			observer.disconnect();
			reports.cleanup();
			cancelAnimationFrame(frame);
			for (const key of active.keys()) clean(key);
		};
	}, [locale, failed, stopped]);
	return null;
}
