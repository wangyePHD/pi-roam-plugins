import { nullable, num, obj } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's web names: its side entry, page slots and messages. */
export const p = plugin("tswy.agent-canvas");

/** What the canvas keeps of its view: world offset and zoom. */
export type CanvasView = { readonly x: number; readonly y: number; readonly scale: number };

/** The view of a session's canvas, kept for the page and (with `stored`) in browser storage per person and device. */
export const ViewSlot = p.pageSlot<CanvasView | null>("view", {
	initial: null,
	stored: { version: 1, schema: nullable(obj({ x: num(), y: num(), scale: num() })) },
});

/** The selected node of a session's canvas, kept for the page's life (not stored across reloads). */
export const SelectionSlot = p.pageSlot<string | null>("selection", { initial: null });

/** Whether the selected node's inspector is open, kept for the page's life per session. */
export const InspectorSlot = p.pageSlot<boolean>("inspector", { initial: false });
