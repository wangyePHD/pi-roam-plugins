import { useEffect } from "react";
import { CHAT_SCOPE } from "./appearance.tsx";

const COPY_ICON =
	'<svg class="tswy-user-copy-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.5"/><path d="M10.75 5V3.75c0-.83-.67-1.5-1.5-1.5h-5c-.83 0-1.5.67-1.5 1.5v5c0 .83.67 1.5 1.5 1.5H5.5"/></svg>';
const CHECK_ICON =
	'<svg class="tswy-user-check-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.25 3 3 6-6.5"/></svg>';

const BLOCK_TAGS = new Set(["P", "DIV", "BLOCKQUOTE", "LI", "PRE"]);

function labels(): { copy: string; copied: string; failed: string } {
	const lang = (document.documentElement.lang || navigator.language || "").toLowerCase();
	if (lang.startsWith("zh")) {
		return lang.includes("tw") || lang.includes("hk") || lang.includes("hant")
			? { copy: "複製訊息", copied: "已複製", failed: "複製失敗" }
			: { copy: "复制消息", copied: "已复制", failed: "复制失败" };
	}
	return { copy: "Copy message", copied: "Copied", failed: "Copy failed" };
}

/** The sent message's words only: no time, status, button icons or hidden copy-only text. */
export function userMessageText(row: HTMLElement): string {
	const bubble = row.firstElementChild;
	if (!(bubble instanceof HTMLElement)) return "";
	const textRoot = bubble.firstElementChild;
	const root = textRoot instanceof HTMLElement ? textRoot : bubble;
	let out = "";
	const line = () => {
		if (out !== "" && !out.endsWith("\n")) out += "\n";
	};
	const walk = (node: Node) => {
		if (node.nodeType === Node.TEXT_NODE) {
			out += node.textContent ?? "";
			return;
		}
		if (!(node instanceof Element)) return;
		if (node.matches('time, [aria-hidden="true"], button, svg, [data-tswy-user-copy]')) return;
		if (node.tagName === "BR") {
			out += "\n";
			return;
		}
		const block = BLOCK_TAGS.has(node.tagName);
		if (block) line();
		for (const child of node.childNodes) walk(child);
		if (block) line();
	};
	walk(root);
	return out
		.replace(/\u200b/g, "")
		.replace(/\u00a0/g, " ")
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export async function writeClipboard(text: string, container?: HTMLElement): Promise<boolean> {
	try {
		if (navigator.clipboard?.writeText !== undefined) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// Permission or an insecure context: use the selection-based fallback below.
	}
	const doc = container?.ownerDocument ?? document;
	if (container && !container.isConnected) return false;
	const focus = doc.activeElement;
	const selection = doc.getSelection();
	const saved = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
	const control = focus instanceof HTMLTextAreaElement || focus instanceof HTMLInputElement ? focus : null;
	const from = control?.selectionStart,
		to = control?.selectionEnd;
	const area = doc.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
	(container ?? doc.body).appendChild(area);
	let ok = false;
	try {
		area.select();
		ok = doc.execCommand("copy");
	} catch {
		ok = false;
	} finally {
		area.remove();
		if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true });
		if (control && from != null && to != null) control.setSelectionRange(from, to);
		if (selection && saved && saved.commonAncestorContainer.isConnected) {
			selection.removeAllRanges();
			selection.addRange(saved);
		}
	}
	return ok;
}

function makeCopyButton(row: HTMLElement, timers: Set<number>): HTMLButtonElement {
	const text = labels();
	const button = document.createElement("button");
	button.type = "button";
	button.setAttribute("data-tswy-user-copy", "");
	button.setAttribute("aria-label", text.copy);
	button.title = text.copy;
	button.innerHTML = COPY_ICON + CHECK_ICON;
	button.addEventListener("click", (event) => {
		event.preventDefault();
		event.stopPropagation();
		const words = userMessageText(row);
		if (words === "") return;
		void writeClipboard(words).then((ok) => {
			const current = labels();
			button.toggleAttribute("data-copied", ok);
			button.toggleAttribute("data-copy-failed", !ok);
			button.setAttribute("aria-label", ok ? current.copied : current.failed);
			button.title = ok ? current.copied : current.failed;
			const timer = window.setTimeout(() => {
				timers.delete(timer);
				button.removeAttribute("data-copied");
				button.removeAttribute("data-copy-failed");
				const next = labels();
				button.setAttribute("aria-label", next.copy);
				button.title = next.copy;
			}, 1400);
			timers.add(timer);
		});
	});
	return button;
}

/** Adds one quiet copy control beside each sent message of the reader in the main transcript. */
export function UserCopyRuntime() {
	useEffect(() => {
		const timers = new Set<number>();
		let frame: number | undefined;

		const sync = () => {
			const rows = document.querySelectorAll<HTMLElement>(`${CHAT_SCOPE} [data-transcript-user="own"]`);
			for (const row of rows) {
				if (row.querySelector(":scope > [data-tswy-user-copy]") !== null) continue;
				if (row.hasAttribute("data-pending") || row.querySelector("[data-transcript-actions]") !== null) continue;
				row.appendChild(makeCopyButton(row, timers));
			}
		};
		const schedule = () => {
			if (frame !== undefined) return;
			frame = window.requestAnimationFrame(() => {
				frame = undefined;
				sync();
			});
		};

		const observer = new MutationObserver(schedule);
		observer.observe(document.body, { childList: true, subtree: true });
		sync();
		return () => {
			observer.disconnect();
			if (frame !== undefined) window.cancelAnimationFrame(frame);
			for (const timer of timers) window.clearTimeout(timer);
			timers.clear();
			for (const button of document.querySelectorAll("[data-tswy-user-copy]")) button.remove();
		};
	}, []);
	return null;
}
