import { bool, int, num, obj, oneOf, plugin, type Static } from "@earendil-works/pi-roam/v1";

/** The maker of this plugin's names. Its only shared state is one personal appearance preference. */
export const p = plugin("tswy.chat-ui");

/** Which part of the conversation's own width the reader prefers. */
export const WidthMode = oneOf("standard", "wide", "full");
export type WidthMode = Static<typeof WidthMode>;

/** The personal chat appearance. Colours and fonts are never stored here: they come from the active theme. */
export const ChatAppearance = obj({
	width: WidthMode,
	fontSize: int({ min: 14, max: 17 }),
	lineHeight: num({ min: 1.5, max: 1.85 }),
	messageGap: int({ min: 16, max: 40 }),
	bubbleWidth: int({ min: 60, max: 90 }),
	compactTools: bool(),
});
export type ChatAppearance = Static<typeof ChatAppearance>;

/** Bounds used by both the server-side preference schema and the personal settings controls. */
export const appearanceLimits = {
	fontSize: { min: 14, max: 17, step: 1 },
	lineHeight: { min: 1.5, max: 1.85, step: 0.01 },
	messageGap: { min: 16, max: 40, step: 2 },
	bubbleWidth: { min: 60, max: 90, step: 1 },
} as const;

export const defaultAppearance: ChatAppearance = {
	width: "standard",
	fontSize: 15,
	lineHeight: 1.68,
	messageGap: 28,
	bubbleWidth: 78,
	compactTools: true,
};

/** The signed-in person's live, persisted main-chat appearance. */
export const appearancePreference = p.preference<ChatAppearance>("appearance", {
	version: 1,
	schema: ChatAppearance,
	default: defaultAppearance,
});
