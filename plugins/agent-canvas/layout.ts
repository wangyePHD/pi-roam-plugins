// The canvas's automatic layout: the main node on the left and the subagents in columns to its right, in the stable
// order the caller gives (never by activity, so a status report never moves a node). Pure arithmetic: no DOM, easy to
// test. All measures are world pixels; the view's zoom and pan live in the canvas.

export const MAIN_W = 232;
export const MAIN_H = 136;
export const SUB_W = 240;
export const SUB_H = 140;
export const PAD = 36;
export const COL_GAP = 112;
export const ROW_GAP = 18;
export const MAX_ROWS = 8;

export type NodeBox = {
	readonly id: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly column: number;
	readonly row: number;
};

export type CanvasLayout = {
	readonly main: NodeBox;
	readonly subs: readonly NodeBox[];
	readonly byId: ReadonlyMap<string, NodeBox>;
	readonly width: number;
	readonly height: number;
};

/** Lay `subIds` out in columns of at most `MAX_ROWS`; the main node centres on the tallest column. */
export function layoutAgents(subIds: readonly string[]): CanvasLayout {
	const count = subIds.length;
	const columns = Math.ceil(count / MAX_ROWS);
	const rowsIn = (column: number) => Math.min(MAX_ROWS, Math.max(0, count - column * MAX_ROWS));
	const tallest =
		columns === 0 ? 0 : Math.max(...Array.from({ length: columns }, (_, column) => columnHeight(rowsIn(column))));
	const contentHeight = Math.max(MAIN_H, tallest);
	const main: NodeBox = {
		id: "main",
		x: PAD,
		y: PAD + (contentHeight - MAIN_H) / 2,
		width: MAIN_W,
		height: MAIN_H,
		column: -1,
		row: 0,
	};
	const subs: NodeBox[] = [];
	const byId = new Map<string, NodeBox>([["main", main]]);
	const firstColumnX = PAD + MAIN_W + COL_GAP;
	for (const [index, id] of subIds.entries()) {
		const column = Math.floor(index / MAX_ROWS);
		const row = index % MAX_ROWS;
		const box: NodeBox = {
			id,
			x: firstColumnX + column * (SUB_W + COL_GAP),
			y: PAD + row * (SUB_H + ROW_GAP),
			width: SUB_W,
			height: SUB_H,
			column,
			row,
		};
		subs.push(box);
		byId.set(id, box);
	}
	const right = columns === 0 ? PAD + MAIN_W : firstColumnX + columns * SUB_W + (columns - 1) * COL_GAP;
	return { main, subs, byId, width: right + PAD, height: contentHeight + PAD * 2 };
}

function columnHeight(rows: number): number {
	return rows <= 0 ? 0 : rows * SUB_H + (rows - 1) * ROW_GAP;
}

/** The cubic curve from the main node's right edge to a subagent node's left edge. */
export function connectorPath(main: NodeBox, sub: NodeBox): string {
	const x1 = main.x + main.width;
	const y1 = main.y + main.height / 2;
	const x2 = sub.x;
	const y2 = sub.y + sub.height / 2;
	const bend = Math.max(40, (x2 - x1) * 0.5);
	return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}

/** Compare two conversation keys numerically when they are decimal (their schema says digits), else as text. */
export function compareConversation(a: string, b: string): number {
	if (/^[0-9]+$/.test(a) && /^[0-9]+$/.test(b)) {
		const left = BigInt(a);
		const right = BigInt(b);
		return left < right ? -1 : left > right ? 1 : 0;
	}
	return a < b ? -1 : a > b ? 1 : 0;
}
