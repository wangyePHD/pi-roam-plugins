import { useEffect } from "react";
import { CHAT_SCOPE } from "./appearance.tsx";
import { failureSummary } from "./failure.ts";

const notice = '[data-notice="negative"]';
const marker = "data-tswy-failure";
function sync(root: Element) {
	const existing = root.querySelector(`:scope > details[${marker}]`);
	// FailureNotice renders icon, title, detail. Never displace native recovery actions.
	const detail = root.children.item(2);
	const raw = detail && detail !== existing ? detail.textContent : "";
	const zh = /[\u4e00-\u9fff]/.test(root.children.item(1)?.textContent ?? "");
	const label =
		root.closest(CHAT_SCOPE) &&
		root.closest("[data-transcript]") &&
		!root.querySelector("button,a,[data-notice-action]") &&
		failureSummary(raw, zh);
	if (!label) {
		existing?.remove();
		return;
	}
	if (existing?.lastElementChild?.textContent === raw && existing.querySelector("strong")?.textContent === label)
		return;
	const details = document.createElement("details");
	details.setAttribute(marker, "");
	const summary = document.createElement("summary");
	const title = document.createElement("strong");
	title.textContent = label;
	const hint = document.createElement("span");
	hint.textContent = zh ? "详情" : "Details";
	summary.append(title, hint);
	const pre = document.createElement("pre");
	pre.textContent = raw;
	details.append(summary, pre);
	if (existing) existing.replaceWith(details);
	else root.append(details);
}
export function FailureNotices() {
	useEffect(() => {
		document.querySelectorAll(notice).forEach(sync);
		const observer = new MutationObserver((records) => {
			const roots = new Set<Element>();
			for (const record of records) {
				const parent = record.target instanceof Element ? record.target : record.target.parentElement;
				const root = parent?.closest(notice);
				if (root) roots.add(root);
				for (const node of record.addedNodes)
					if (node instanceof Element) {
						if (node.matches(notice)) roots.add(node);
						for (const child of node.querySelectorAll(notice)) roots.add(child);
					}
			}
			for (const root of roots) if (root.isConnected) sync(root);
		});
		observer.observe(document.body, { childList: true, subtree: true, characterData: true });
		return () => {
			observer.disconnect();
			document.querySelectorAll(`details[${marker}]`).forEach((node) => {
				node.remove();
			});
		};
	}, []);
	return null;
}
