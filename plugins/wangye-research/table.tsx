import { useMemo, useState } from "react";
import styles from "./table.module.css";
import type { Chart, Table } from "./types.ts";

type Cell = number | string;
type Sort = { column: number; direction: 1 | -1 };
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const pageSize = 12;

export function selectRows(rows: Table["rows"], query: string, sort?: Sort) {
	const needle = query.trim().toLowerCase();
	const selected = needle
		? rows.filter((row) => row.some((cell) => String(cell).toLowerCase().includes(needle)))
		: rows;
	if (!sort) return selected;
	const { column, direction } = sort;
	return selected.toSorted((a, b) => {
		const left = a[column] ?? "",
			right = b[column] ?? "";
		if (left === "") return right === "" ? 0 : 1;
		if (right === "") return -1;
		if (typeof left === "number" && typeof right === "number") return direction * (left - right);
		if (typeof left !== typeof right) return direction * (typeof left === "number" ? -1 : 1);
		return direction * collator.compare(String(left), String(right));
	});
}

function csvCell(value: Cell) {
	// Quoting alone doesn't disable formulas in spreadsheet applications.
	const unsafe = typeof value === "string" && /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(value);
	return `"${unsafe ? "'" : ""}${String(value).replaceAll('"', '""')}"`;
}
export function csvText(columns: string[], rows: Cell[][]) {
	const line = (row: Cell[]) => columns.map((_, i) => csvCell(row[i] ?? "")).join(",");
	return `\uFEFF${[line(columns), ...rows.map(line)].join("\r\n")}\r\n`;
}
const escapes: Record<string, string> = {
	"\\": "\\textbackslash{}",
	"~": "\\textasciitilde{}",
	"^": "\\textasciicircum{}",
};
function texCell(value: Cell) {
	return String(value)
		.replace(/\p{Cc}/gu, " ")
		.replace(/[\\{}$&#%_^~]/g, (c) => escapes[c] ?? `\\${c}`);
}
export function latexText(columns: string[], rows: Cell[][]) {
	const line = (row: Cell[]) => `${columns.map((_, i) => texCell(row[i] ?? "")).join(" & ")} \\\\`;
	return [
		`\\begin{tabular}{${"l".repeat(columns.length)}}`,
		"\\hline",
		line(columns),
		"\\hline",
		...rows.map(line),
		"\\hline",
		"\\end{tabular}",
		"",
	].join("\n");
}
function download(title: string, extension: "csv" | "tex", text: string) {
	const anchor = document.createElement("a");
	const mime = extension === "csv" ? "text/csv" : "text/plain";
	anchor.href = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
	anchor.download = `${
		title
			.replace(/[^\p{L}\p{N} _-]/gu, "_")
			.trim()
			.slice(0, 64) || "data"
	}.${extension}`;
	document.body.append(anchor);
	try {
		anchor.click();
	} finally {
		anchor.remove();
		setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
	}
}
export function chartCSV(block: Chart) {
	const extra = block.series.some((s) => s.points.some((p) => p[2] !== undefined));
	const columns = ["系列", block.xLabel || "x", block.yLabel || "y"];
	if (extra) columns.push("误差");
	const labels = block.labels;
	const byX = new Map<number, string>();
	if (labels?.length) {
		columns.push("标签");
		// Match the chart axis, including sparse or shuffled series.
		const keys = [...new Set(block.series.flatMap((s) => s.points.map((p) => p[0])))].sort((a, b) => a - b);
		const indexed = keys.every((x) => Number.isInteger(x) && x >= 0 && x < labels.length);
		for (const [i, x] of keys.entries()) byX.set(x, labels[indexed ? x : i] ?? "");
	}
	const rows = block.series.flatMap(({ name, points }) =>
		points.map(([x, y, error]) => {
			const row: Cell[] = [name, x, y];
			if (extra) row.push(error ?? "");
			if (labels?.length) row.push(byX.get(x) ?? "");
			return row;
		}),
	);
	return csvText(columns, rows);
}
export function saveCSV(block: Chart) {
	download(block.title, "csv", chartCSV(block));
}

export function GridTable({ block }: { block: Table }) {
	const [query, setQuery] = useState("");
	const [sort, setSort] = useState<Sort>();
	const [page, setPage] = useState(0);
	const { columns, rows } = block;
	const selected = useMemo(() => selectRows(rows, query, sort), [rows, query, sort]);
	const last = Math.max(0, Math.ceil(selected.length / pageSize) - 1);
	const current = Math.min(page, last);
	const start = current * pageSize;
	function toggle(column: number) {
		setSort(
			sort?.column !== column
				? { column, direction: 1 }
				: sort.direction === 1
					? { column, direction: -1 }
					: undefined,
		);
		setPage(0);
	}
	if (!columns.length) return <div className={styles.empty}>暂无列</div>;
	return (
		<div className={styles.grid}>
			<div className={styles.tools}>
				<input
					type="search"
					aria-label="筛选表格"
					placeholder="筛选所有列…"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setPage(0);
					}}
				/>
				<div className={styles.group}>
					<button
						type="button"
						disabled={!selected.length}
						title="导出所有筛选结果为 CSV"
						onClick={() => download(block.title, "csv", csvText(columns, selected))}
					>
						↓ CSV
					</button>
					<button
						type="button"
						disabled={!selected.length}
						title="导出所有筛选结果为 LaTeX"
						onClick={() => download(block.title, "tex", latexText(columns, selected))}
					>
						↓ LaTeX
					</button>
				</div>
			</div>
			<div className={styles.scroller}>
				<table aria-label={block.title}>
					<thead>
						<tr>
							{columns.map((name, i) => {
								const direction = sort?.column === i ? sort.direction : 0;
								return (
									<th
										key={`${i}:${name}`}
										scope="col"
										aria-sort={direction === 1 ? "ascending" : direction ? "descending" : "none"}
									>
										<button type="button" onClick={() => toggle(i)}>
											{name || `列 ${i + 1}`}{" "}
											<span aria-hidden="true">{direction === 1 ? "↑" : direction ? "↓" : "↕"}</span>
										</button>
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody>
						{selected.slice(start, start + pageSize).map((row, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: Stateless slots; duplicate rows have no identity.
							<tr key={start + index}>
								{columns.map((name, i) => (
									<td key={`${i}:${name}`} className={typeof row[i] === "number" ? styles.numeric : undefined}>
										{row[i] ?? ""}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{!selected.length && <div className={styles.empty}>{rows.length ? "没有匹配的记录" : "暂无数据"}</div>}
			<div className={styles.footer}>
				<span aria-live="polite">
					{selected.length === rows.length
						? `共 ${rows.length} 行`
						: `匹配 ${selected.length} / ${rows.length} 行`}
				</span>
				{last > 0 && (
					<div className={styles.group}>
						<button type="button" aria-label="上一页" disabled={!current} onClick={() => setPage(current - 1)}>
							‹
						</button>
						<span>
							{current + 1} / {last + 1}
						</span>
						<button
							type="button"
							aria-label="下一页"
							disabled={current === last}
							onClick={() => setPage(current + 1)}
						>
							›
						</button>
					</div>
				)}
			</div>
		</div>
	);
}
