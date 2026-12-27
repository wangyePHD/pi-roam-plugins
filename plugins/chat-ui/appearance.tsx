import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect } from "react";
import { appearancePreference, type ChatAppearance, defaultAppearance } from "./plugin.ts";

/** Only the coding app's main transcript pane; never the rail, right pane or a side-chat pane. */
export const CHAT_SCOPE = ':where([data-pane-body][data-pane="transcript"], [data-coding-strip-body="transcript"])';

const PROPERTIES = [
	"--tswy-chat-measure",
	"--tswy-chat-reading",
	"--tswy-chat-body-size",
	"--tswy-chat-body-leading",
	"--tswy-chat-message-gap",
	"--tswy-chat-bubble-max",
	"--tswy-activity-font",
	"--tswy-activity-height",
	"--tswy-activity-row-gap",
	"--tswy-chat-column-max",
] as const;

/** Validated preference values as CSS custom properties. No colour or font-family is ever stored here. */
export function appearanceVars(a: ChatAppearance): Record<(typeof PROPERTIES)[number], string> {
	const full = a.width === "full";
	const measure = full ? "calc(100cqw - 2 * var(--tswy-chat-gutter))" : a.width === "wide" ? "1080px" : "840px";
	return {
		"--tswy-chat-measure": measure,
		"--tswy-chat-reading": a.width === "standard" ? "46em" : "none",
		"--tswy-chat-body-size": `${a.fontSize}px`,
		"--tswy-chat-body-leading": a.lineHeight.toFixed(2),
		"--tswy-chat-message-gap": `${a.messageGap}px`,
		"--tswy-chat-bubble-max": `${a.bubbleWidth}%`,
		"--tswy-activity-font": a.compactTools ? "11.5px" : "13px",
		"--tswy-activity-height": a.compactTools ? "26px" : "30px",
		"--tswy-activity-row-gap": a.compactTools ? "4px" : "7px",
		"--tswy-chat-column-max": full ? "none" : `calc(${measure} + 2 * var(--tswy-chat-gutter))`,
	};
}

// One live appearance per page. The saved account value and an optional unsaved settings preview
// feed the same writer, so a preview never fights the saved value while a slider is moving.
let savedValue: ChatAppearance = defaultAppearance;
let previewValue: ChatAppearance | undefined;

function panes(): HTMLElement[] {
	return Array.from(document.querySelectorAll<HTMLElement>(CHAT_SCOPE));
}

function write(): void {
	const values = appearanceVars(previewValue ?? savedValue);
	for (const pane of panes()) {
		for (const property of PROPERTIES) {
			const next = values[property];
			if (pane.style.getPropertyValue(property) !== next) pane.style.setProperty(property, next);
		}
	}
}

function clear(): void {
	for (const pane of panes()) {
		for (const property of PROPERTIES) pane.style.removeProperty(property);
	}
}

/** Applies a settings draft immediately; passing undefined returns to the saved value. */
export function setAppearancePreview(value: ChatAppearance | undefined): void {
	previewValue = value;
	write();
}

/** Applies the current saved preference, and keeps it on panes mounted later (routes, splits, tabs). */
export function AppearanceRuntime() {
	const [appearance] = usePreference(appearancePreference);
	useLayoutEffect(() => {
		savedValue = appearance;
		write();
	}, [appearance]);
	useLayoutEffect(() => {
		const observer = new MutationObserver(write);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["style"],
		});
		write();
		return () => {
			observer.disconnect();
			savedValue = defaultAppearance;
			previewValue = undefined;
			clear();
		};
	}, []);
	return null;
}
