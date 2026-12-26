export type Point = [number, number, number?];
export type Chart = {
	kind: "line" | "scatter" | "bar";
	title: string;
	xLabel?: string;
	yLabel?: string;
	series: { name: string; points: Point[] }[];
	labels?: string[];
};
export type Matrix = { kind: "heatmap"; title: string; values: number[][]; rows?: string[]; columns?: string[] };
export type Box = { kind: "box"; title: string; groups: { name: string; values: number[] }[] };
export type Table = { kind: "table"; title: string; columns: string[]; rows: (string | number)[][] };
export type Media = { kind: "image" | "pdf"; title: string; path: string; caption?: string; page?: number };
export type Metric = { kind: "metric"; title: string; value: number | string; unit?: string; note?: string };
export type Progress = { kind: "progress"; title: string; current: number; total: number; note?: string };
export type Note = { kind: "text" | "log" | "formula"; title: string; text: string };
export type Feed = {
	kind: "feed";
	title: string;
	path: string;
	view: "line" | "bar" | "scatter" | "table" | "log";
	seconds?: number;
};
export type Block = Feed | Chart | Matrix | Box | Table | Media | Metric | Progress | Note;
export type Board = { id: string; title: string; revision: number; updated: number; blocks: Block[] };
export type Snapshot = { version: number; active: string; boards: Board[] };
export type Cmd = {
	op: "put" | "append" | "remove" | "show" | "list" | "read" | "patch";
	id?: string;
	title?: string;
	blocks?: Block[];
	revision?: number;
	index?: number;
};
