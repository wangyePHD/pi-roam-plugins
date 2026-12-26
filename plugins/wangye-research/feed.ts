import type { Block, Chart, Point, Table } from "./types.ts";

type Cell = string | number;
const MAX_ROWS = 5000;
const MAX_COLUMNS = 64;
const MAX_SERIES = 16;
const MAX_POINTS = 20000;

function cell(value: unknown): Cell {
	if (value == null) return "";
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "object") return JSON.stringify(value);
	const text = String(value);
	const trimmed = text.trim();
	if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
		const n = Number(trimmed);
		if (Number.isFinite(n)) return n;
	}
	return text;
}

function* jsonRows(source: string, names: string[]): Generator<Cell[]> {
	const indices = new Map<string, number>();
	for (const [line] of source.matchAll(/[^\r\n]+/g)) {
		let item: unknown;
		try {
			item = JSON.parse(line);
		} catch {
			continue;
		} // An append may end inside a JSON record.
		if (Array.isArray(item)) {
			yield item.slice(0, MAX_COLUMNS).map(cell);
		} else if (item && typeof item === "object") {
			const row: Cell[] = [];
			for (const [key, value] of Object.entries(item)) {
				let index = indices.get(key);
				if (index === undefined) {
					if (indices.size >= MAX_COLUMNS) continue;
					index = indices.size;
					indices.set(key, index);
					names[index] = key;
				}
				row[index] = cell(value);
			}
			if (row.length) yield row;
		}
	}
}

// A tab outside quotes takes precedence over commas in TSV text fields.
function separator(source: string) {
	let quoted = false;
	for (const ch of source) {
		if (ch === '"') quoted = !quoted;
		if (quoted) continue;
		if (ch === "\t") return ch;
		if (ch === "\n" || ch === "\r") break;
	}
	return ",";
}

function* delimited(source: string, names: string[]): Generator<Cell[]> {
	const sep = separator(source);
	let quoted = false,
		first = true,
		width = 0;
	let field = "",
		row: Cell[] = [];
	for (let i = 0; i <= source.length; i++) {
		const ch = source[i];
		if (quoted) {
			if (ch === '"') {
				if (source[i + 1] === '"') {
					field += '"';
					i++;
				} else quoted = false;
			} else if (ch === undefined) return;
			else field += ch;
		} else if (ch === '"' && !field) quoted = true;
		else if (ch === sep || ch === "\n" || ch === "\r" || ch === undefined) {
			if (row.length < MAX_COLUMNS) row.push(cell(field));
			field = "";
			if (ch === sep) continue;
			if (ch === undefined && row.length < width) return;
			if (row.some((v) => typeof v === "number" || v.trim())) {
				if (first) {
					first = false;
					width = row.length;
					if (!row.some((v) => typeof v === "number")) {
						names.push(...row.map((v) => String(v).trim()));
						row = [];
						continue;
					}
				}
				yield row;
			}
			row = [];
		} else field += ch;
	}
}

function rows(source: string, names: string[]) {
	const head = source.slice(0, 8192).split(/\r?\n/, 4);
	const json =
		/^\s*[[{]/.test(source) || (!/[,\t]/.test(head[0]) && head.slice(1).some((line) => /^\s*[[{]/.test(line)));
	return json ? jsonRows(source, names) : delimited(source, names);
}
function column(names: string[], index: number) {
	return names[index] || `列 ${index + 1}`;
}

function table(source: string, title: string): Table {
	const names: string[] = [];
	const ring: Cell[][] = [];
	let count = 0,
		width = 0;
	for (const row of rows(source, names)) {
		width = Math.max(width, row.length);
		ring[count++ % MAX_ROWS] = row;
	}
	const columns = Array.from({ length: Math.max(width, names.length) }, (_, i) => column(names, i));
	const recent = Array.from({ length: ring.length }, (_, i) => {
		const row = ring[(Math.max(0, count - MAX_ROWS) + i) % MAX_ROWS];
		return columns.map((_, j) => row[j] ?? "");
	});
	return { kind: "table", title, columns, rows: recent };
}

// Keep endpoints and each bucket's extrema in input order, even with unsorted x.
function sampler(count: number, budget: number) {
	const points: Point[] = [];
	const buckets = Math.floor((budget - 2) / 2);
	let index = 0,
		bucket = -1,
		low = 0,
		high = 0;
	return {
		points,
		add(x: number, y: number) {
			const i = index++;
			if (count <= budget || i === 0 || i === count - 1) {
				points.push([x, y]);
				return;
			}
			const next = Math.floor(((i - 1) * buckets) / (count - 2));
			if (bucket !== next) {
				bucket = next;
				low = high = points.length;
				points.push([x, y]);
			} else if (y < points[low][1] || y > points[high][1]) {
				const isLow = y < points[low][1];
				const keep = isLow ? high : low;
				const start = Math.min(low, high);
				points[start] = points[keep];
				points[start + 1] = [x, y];
				low = isLow ? start + 1 : start;
				high = isLow ? start : start + 1;
			}
		},
	};
}

export function parseFeed(content: string, kind: Chart["kind"] | "table" | "log", title: string): Block {
	const text = content.replace(/^\uFEFF/, "");
	if (kind === "log") return { kind, title, text: text.slice(-65536) };
	const source = text.replace(/^(?:[ \t]*[\r\n])+/, "");
	if (kind === "table") return table(source, title);
	// Count first so memory for chart points is bounded independently of file size.
	const names: string[] = [];
	const counts: number[] = Array(MAX_COLUMNS).fill(0);
	let width = 0;
	for (const row of rows(source, names)) {
		width = Math.max(width, row.length);
		if (typeof row[0] !== "number") continue;
		for (let i = 0; i < row.length; i++) if (typeof row[i] === "number") counts[i]++;
	}
	const single = Math.max(width, names.length) === 1;
	const indices = counts.flatMap((n, i) => (n && (single || i > 0) ? [i] : [])).slice(0, MAX_SERIES);
	const budget = Math.floor(MAX_POINTS / Math.max(1, indices.length));
	const series = indices.map((i) => ({ name: column(names, i), ...sampler(counts[i], budget) }));
	if (series.length) {
		let index = 0;
		for (const row of rows(source, [])) {
			const x = single ? index++ : row[0];
			if (typeof x !== "number") continue;
			for (let j = 0; j < indices.length; j++) {
				const y = row[indices[j]];
				if (typeof y === "number") series[j].add(x, y);
			}
		}
	}
	return {
		kind,
		title,
		xLabel: single ? "序号" : column(names, 0),
		series: series.map(({ name, points }) => ({ name, points })),
	};
}
