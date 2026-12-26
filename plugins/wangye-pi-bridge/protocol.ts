export type Op =
	| "probe"
	| "start"
	| "send"
	| "list"
	| "status"
	| "logs"
	| "results"
	| "pause"
	| "resume"
	| "stop"
	| "recover"
	| "board";
export type Command = {
	op: Op;
	id?: string;
	mode?: "cli" | "research";
	prompt?: string;
	minutes?: number;
	budget?: number;
	model?: string;
	project?: string;
};
export type Event = Record<string, unknown>;
export type Row = { run: number; metric: number | null; status: string; description: string; commit: string };
export type Stats = { name: string; unit: string; direction: string; total: number; rows: Row[] };
export type Job = {
	id: string;
	mode: "cli" | "research";
	state: string;
	started: number;
	updated: number;
	work: string;
	model: string;
	cost: number;
	tokens: number;
	minutes: number;
	budget: number;
	reason: string;
	answer: string;
};
