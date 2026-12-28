import { useEffect } from "react";
import { CHAT_SCOPE } from "./appearance.tsx";
import { inlinePath } from "./file-target.ts";

export const fileScope = `${CHAT_SCOPE}, [data-subagents-pane]`;
const tagged = "code[data-tswy-inline-path]";
const matcher = "[data-transcript-markdown] code";
function clear(node: HTMLElement) {
	node.removeAttribute("data-tswy-inline-path");
	node.removeAttribute("role");
	node.removeAttribute("tabindex");
}
function update(node: HTMLElement) {
	const ours = node.matches(tagged);
	if (!ours && (node.hasAttribute("role") || node.hasAttribute("tabindex"))) return;
	if (
		node.closest(fileScope) &&
		!node.closest("a,button,pre,[data-code-snippet],[contenteditable=true]") &&
		node.matches(matcher) &&
		inlinePath(node.textContent ?? "")
	) {
		if (!ours) {
			node.setAttribute("data-tswy-inline-path", "");
			node.setAttribute("role", "button");
			node.tabIndex = 0;
		}
	} else if (ours) clear(node);
}
// Only inspect changed code spans, never the whole transcript on a streaming token.
export function InlineFiles() {
	useEffect(() => {
		const visit = (node: Element) => {
			if (node instanceof HTMLElement && node.matches("code")) update(node);
			for (const code of node.querySelectorAll<HTMLElement>("code")) update(code);
		};
		document.querySelectorAll<HTMLElement>(matcher).forEach(update);
		const mo = new MutationObserver((records) => {
			const changed = new Set<HTMLElement>();
			for (const record of records) {
				const parent = record.target instanceof Element ? record.target : record.target.parentElement;
				const code = parent?.closest<HTMLElement>("code");
				if (code) changed.add(code);
				for (const n of record.addedNodes) if (n instanceof Element) visit(n);
			}
			for (const n of changed) update(n);
		});
		mo.observe(document.body, { subtree: true, childList: true, characterData: true });
		return () => {
			mo.disconnect();
			document.querySelectorAll<HTMLElement>(tagged).forEach(clear);
		};
	}, []);
	return null;
}
