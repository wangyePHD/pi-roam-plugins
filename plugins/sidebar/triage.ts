// The session triage rules, from T3 Thread: which group a session falls in from its marks and what it asks of the
// person, and the clock arithmetic the snooze choices use.

export type Group = "pinned" | "inbox" | "working" | "snoozed" | "settled";
export const indefinite = Number.MAX_SAFE_INTEGER;
export const hour = 3_600_000;

export type Facts = {
	pinned: boolean;
	working: boolean;
	failed: boolean;
	asking: boolean;
	touched: number;
	disposition: unknown;
	until: number;
	seen: number;
};

export function classify(facts: Facts, now: number): { group: Group; clear: boolean } {
	const { disposition: state, working, asking, failed, pinned } = facts;
	// Manual placement wins over current attention, not over subsequent activity.
	if (state === "working" || state === "inbox" || state === "filed" || state === "deferred") {
		const current = facts.touched <= facts.seen;
		if (pinned) return { group: "pinned", clear: true };
		if (state === "deferred" && (current || (!failed && !asking))) return { group: "snoozed", clear: false };
		if (current && state !== "deferred") return { group: state === "filed" ? "settled" : state, clear: false };
		return { group: working && !asking ? "working" : "inbox", clear: true };
	}
	// A completion is not an interruption. A failure or a question is.
	const sleeping = state === "snoozed" && facts.until > now && !failed && !asking;
	const done = state === "settled" && facts.touched <= facts.seen && !working && !asking;
	const clear = (state === "snoozed" && !sleeping) || (state === "settled" && !done);
	if (sleeping) return { group: "snoozed", clear };
	if (pinned) return { group: "pinned", clear };
	if (done) return { group: "settled", clear };
	return { group: working && !asking ? "working" : "inbox", clear };
}

// Calendar days keep the user's wall clock across daylight saving transitions.
export function later(now: number, days: number, atHour?: number) {
	const date = new Date(now);
	date.setDate(date.getDate() + days);
	if (atHour !== undefined) date.setHours(atHour, 0, 0, 0);
	return date.getTime();
}

export function monday(now: number) {
	return later(now, 7 - ((new Date(now).getDay() + 6) % 7), 9);
}

export function localInput(at: number) {
	return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A project's leading emoji (if any) as its icon, and the rest of its name. */
export function badge(name: string) {
	const text = name.trim();
	const first = segments.segment(text).containing(0)?.segment ?? "";
	const emoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(first);
	return emoji ? { icon: first, label: text.slice(first.length).trim() } : { icon: "", label: text };
}
