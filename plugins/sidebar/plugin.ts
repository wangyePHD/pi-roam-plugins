// The maker of the plugin's names: each is `<name>.<short>` (writing-plugins.md, step 1). A module of its own that
// imports nothing of the plugin's, so every file declaring a name imports it without a cycle.
//
// The session triage marks and selections follow T3 Thread (xingkaixin.t3-thread): a session is active, snoozed until
// a time, or settled through the activity it was settled at; pinned uses the coding app's own `pi.coding.pinned` mark,
// which is referenced by wire name and never registered here twice.

import {
	allOf,
	anyOf,
	attention,
	int,
	marked,
	NO_TIME,
	oneOf,
	plugin,
	type SelectionDefinition,
	str,
	unread,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";

export const sidebarPlugin = plugin("tswy.sidebar");

/** The coding app's pin mark: only its wire name is referenced. */
export const pin = { name: "pi.coding.pinned" };
/** Active, snoozed, or settled. */
export const disposition = sidebarPlugin.mark(
	"disposition",
	oneOf("active", "snoozed", "settled", "inbox", "working", "filed", "deferred"),
	"active",
);
/** The time (ms) a snooze ends. */
export const until = sidebarPlugin.mark("until", int({ min: 0 }), 0);
/** The session activity (`touchedAt`) a settle was made at: newer activity brings it back. */
export const seen = sidebarPlugin.mark("settled-through", int({ min: 0 }), 0);

function sessions(name: string, where: NonNullable<SelectionDefinition["where"]>, wakeOrder = false) {
	return sidebarPlugin.selection(name, {
		kinds: [SessionWorkspace],
		depth: "below",
		where,
		sort: wakeOrder ? [{ by: "mark", mark: until.name, dir: "asc" }] : [{ by: "touchedAt", dir: "desc" }],
	});
}

const normal = marked(disposition, "active");
const loose = marked(pin, false);
export const lists = {
	answers: sessions("answers", anyOf(unread(ReadAt, SessionSummary.field("answeredAt")), marked(ReadAt, NO_TIME))),
	inbox: sessions("inbox", allOf(loose, normal, attention("none", "failed", "needs-you"))),
	working: sessions("working", allOf(loose, normal, attention("working"))),
	pinned: sessions("pins", marked(pin, true)),
	manual: sessions("manual", anyOf(marked(disposition, "inbox"), marked(disposition, "working"))),
	snoozed: sessions("snoozed", anyOf(marked(disposition, "snoozed"), marked(disposition, "deferred")), true),
	settled: sessions("settled", anyOf(marked(disposition, "settled"), marked(disposition, "filed"))),
	interrupted: sessions("interrupted", allOf(marked(disposition, "snoozed"), attention("failed", "needs-you"))),
	changed: sessions("changed", allOf(marked(disposition, "settled"), unread(seen, "touchedAt"))),
};

// One private mark per project. Its empty fallback removes both settings atomically.
export const appearance = sidebarPlugin.mark("project-appearance", str({ max: 96 }), "");
export const projects = sidebarPlugin.selection("project-badges", {
	kinds: [Project],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
