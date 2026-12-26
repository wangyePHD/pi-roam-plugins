export type Scope = "global" | "project" | "session";
export type Item = {
	id: string;
	scope: Scope;
	text: string;
	source: string;
	updated: number;
	pinned: boolean;
	archived: boolean;
	revision: number;
	localOnly?: boolean;
};
export type Command = {
	op:
		| "quality"
		| "list"
		| "search"
		| "save"
		| "update"
		| "forget"
		| "history"
		| "capture"
		| "recall"
		| "settings"
		| "sync"
		| "link"
		| "insight"
		| "status"
		| "enqueue"
		| "meter"
		| "flush";
	automatic?: boolean;
	mode?: Mode;
	action?: "yes" | "no" | "confirm" | "replace" | "restore" | "relate" | "unlink";
	other?: string;
	otherRevision?: number;
	turn?: Turn;
	estimated?: number;
	binding?: string;
	localOnly?: boolean;
	smart?: boolean;
	scope?: Scope;
	id?: string;
	text?: string;
	revision?: number;
	pinned?: boolean;
	archived?: boolean;
	enabled?: boolean;
};
export type Turn = { question: string; answer: string };
export type Usage = {
	injections: number;
	estimated: number;
	skipped: number;
	batches: number;
	prompt: number;
	output: number;
	failures: number;
	queued: number;
	merged: number;
};
export type Result = {
	usage?: Usage;
	items: Item[];
	enabled: boolean;
	error?: string;
	sync?: { state: string; last: number; project: string; smart: boolean; inProject: boolean };
};
export type ProjectTotals = Pick<
	Usage,
	"injections" | "skipped" | "estimated" | "batches" | "prompt" | "output" | "failures"
>;
export type LibraryData = {
	mode?: Mode;
	quality?: Record<string, Quality>;
	conflicts?: { a: string; b: string; reason: string }[];
	traces?: Trace[];
	totals?: ProjectTotals;
	groups: { binding: string; name: string }[];
	records: (Item & { binding: string })[];
	state: string;
	last: number;
	error?: string;
};
export type Mode = "lean" | "balanced" | "deep";
export type Quality = {
	yes: number;
	no: number;
	confirmed?: boolean;
	origin?: "manual" | "explicit" | "local";
	replacedBy?: string;
	related?: string[];
};
export type Trace = { at: number; ms: number; ids: string[]; reasons: string[]; estimated: number; count: number };
