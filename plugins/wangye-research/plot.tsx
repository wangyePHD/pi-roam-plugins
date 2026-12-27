import { type PointerEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import css from "./plot.module.css";
import type { Chart, Point } from "./types.ts";
import { Viewer } from "./viewer.tsx";

const palette = ["#3687dc", "#d97831", "#10a08e", "#9871df", "#db5886", "#8b9e33", "#339fbf", "#b98153"];
const top = 16,
	bottom = 233,
	height = 290;
const finite = Number.isFinite;
function valid(p: Point) {
	return p && finite(p[0]) && finite(p[1]);
}
function error(p: Point) {
	return finite(p[2]) ? Math.abs(p[2] ?? 0) : 0;
}
function bound(n: number) {
	return Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, n));
}
function fmt(n: number, digits = 6) {
	return Number(n.toPrecision(digits)).toString();
}
function short(s: string, n: number) {
	return s.length > n
		? `${Array.from(s.slice(0, n + 1))
				.slice(0, n - 1)
				.join("")
				.replace(/[\uD800-\uDFFF]$/u, "")}…`
		: s;
}
function px(n: number) {
	return Math.round(n * 100) / 100;
}

// Work in scaled units so both subnormal and near-limit values can share axis code.
function axis(lo: number, hi: number, start: number, end: number, count: number, pad: number, zoom = 1, focus = 0.5) {
	const magnitude = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
	const unit = 10 ** Math.floor(Math.log10(magnitude)) || magnitude;
	const a = lo / unit,
		b = hi / unit;
	const margin = a === b ? 0.1 : Math.max((b - a) * pad, Number.EPSILON * 4);
	const span = b - a + 2 * margin;
	const extent = span / zoom;
	const min = a - margin + Math.max(0, Math.min(span - extent, span * focus - extent / 2));
	const pos = (v: number) => start + ((v / unit - min) / extent) * (end - start);
	const raw = extent / count,
		base = 10 ** Math.floor(Math.log10(raw));
	const step = ([1, 2, 2.5, 5, 10].find((m) => m * base >= raw) ?? 10) * base;
	const ticks: { value: number; pos: number; label: string }[] = [];
	const first = Math.ceil(min / step - 1e-10);
	for (let i = 0; i <= count + 1; i++) {
		const t = (first + i) * step;
		if (t > min + extent + step * 1e-9) break;
		const value = t * unit;
		if (!finite(value) || ticks.some((k) => k.value === value)) continue;
		ticks.push({
			value,
			pos: pos(value),
			label: fmt(value, Math.min(17, Math.max(5, 3 - Math.floor(Math.log10(step))))),
		});
	}
	return { pos, ticks };
}

type Hit = { x: number; y: number; point: Point; name: string; color: string };
function layout(block: Chart, width: number, hidden: Set<number>, zoom: number, focus: number) {
	const groups = block.series
		.map((s, i) => ({ ...s, id: i, color: palette[i % palette.length] }))
		.filter((s) => !hidden.has(s.id));
	const bar = block.kind === "bar";
	const xs = new Set<number>();
	let low = bar ? 0 : Infinity,
		high = bar ? 0 : -Infinity;
	for (const s of groups)
		for (const p of s.points) {
			if (!valid(p)) continue;
			xs.add(p[0]);
			low = Math.min(low, bound(p[1] - error(p)));
			high = Math.max(high, bound(p[1] + error(p)));
		}
	const keys = [...xs].sort((a, b) => a - b);
	if (!keys.length) return null;
	const y = axis(low, high, bottom, top, 5, 0.06);
	const left = Math.min(
		width * 0.39,
		Math.max(52, Math.max(...y.ticks.map((t) => t.label.length)) * 7 + 12 + (block.yLabel ? 18 : 0)),
	);
	const right = width - 36;
	const count = Math.max(2, Math.floor((right - left) / 76));
	const x = axis(
		keys[0],
		keys.at(-1)!,
		left,
		right,
		count,
		bar ? 0.5 / Math.max(1, keys.length - 1) : 0.035,
		zoom,
		focus,
	);
	const labels = block.labels;
	const categories = labels?.length
		? [...new Set(block.series.flatMap((s) => s.points.filter(valid).map((p) => p[0])))].sort((a, b) => a - b)
		: keys;
	const indexed = labels && categories.every((v) => Number.isInteger(v) && v >= 0 && v < labels.length);
	const labelMap = new Map(categories.map((v, i) => [v, labels?.[indexed ? v : i] ?? fmt(v)]));
	const ticks =
		labels?.length || (bar && keys.length <= count + 1)
			? keys.map((value) => ({ value, pos: x.pos(value), label: labelMap.get(value)! }))
			: x.ticks;
	let last = -Infinity;
	const xticks = ticks.filter((t) => {
		if (t.pos < left || t.pos > right || t.pos - last < Math.min(64, (right - left) / count - 1)) return false;
		last = t.pos;
		return true;
	});
	let gap = right - left;
	for (let i = 1; i < keys.length; i++) gap = Math.min(gap, x.pos(keys[i]) - x.pos(keys[i - 1]));
	const band = Math.min(96, gap * 0.76),
		slot = band / groups.length;
	const hits: Hit[] = [];
	const paths = groups.map((s, index) => {
		let marks = "",
			errors = "",
			dots = "",
			connected = false;
		for (const p of s.points) {
			if (!valid(p)) {
				connected = false;
				continue;
			}
			const u = px(x.pos(p[0]) + (bar ? slot * (index + 0.5) - band / 2 : 0)),
				v = px(y.pos(p[1]));
			const firstPoint = !connected;
			if (block.kind === "line") {
				marks += `${connected ? "L" : "M"}${u},${v}`;
				connected = true;
			}
			if (u < left - band || u > right + band) continue;
			if (u >= left && u <= right) hits.push({ x: u, y: v, point: p, name: s.name, color: s.color });
			if (bar) {
				const half = Math.max(0.05, slot * 0.45);
				marks += `M${px(u - half)},${px(y.pos(0))}V${v}H${px(u + half)}V${px(y.pos(0))}Z`;
			} else if (block.kind === "scatter" || s.points.length < 100 || firstPoint) dots += `M${u},${v}h.01`;
			const e = error(p);
			if (e) {
				const hi = px(y.pos(bound(p[1] + e))),
					lo = px(y.pos(bound(p[1] - e)));
				errors += `M${u},${hi}V${lo}M${u - 3},${hi}h6M${u - 3},${lo}h6`;
			}
		}
		return { ...s, marks, dots, errors };
	});
	return { paths, hits, left, right, xticks, yticks: y.ticks, labelMap };
}

function download(source: SVGSVGElement, block: Chart, hidden: Set<number>) {
	const svg = source.cloneNode(true) as SVGSVGElement;
	svg.querySelector("[data-cursor]")?.remove();
	svg.setAttribute("color", "#364153");
	const width = Number(source.getAttribute("viewBox")?.split(" ")[2]) || 540;
	let h = height;
	for (const [i, s] of block.series.entries()) {
		if (hidden.has(i)) continue;
		const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
		label.setAttribute("x", "16");
		label.setAttribute("y", String(h + 13));
		label.setAttribute("fill", palette[i % palette.length]);
		label.textContent = `● ${short(s.name, Math.floor(width / 12) - 4)}`;
		svg.append(label);
		h += 20;
	}
	svg.setAttribute("viewBox", `0 0 ${width} ${h + 8}`);
	svg.setAttribute("width", String(width));
	svg.setAttribute("height", String(h + 8));
	const link = document.createElement("a");
	link.download = `${block.title || "图表"}.svg`;
	link.href = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function Plot({ block, onCSV }: { block: Chart; onCSV?: () => void }) {
	const ref = useRef<SVGSVGElement>(null);
	const clip = useId().replace(/[^a-zA-Z0-9_-]/g, "");
	const [width, setWidth] = useState(540);
	const [hidden, setHidden] = useState(() => new Set<number>());
	const [zoom, setZoom] = useState(1);
	const [focus, setFocus] = useState(0.5);
	const [cursor, setCursor] = useState<Hit | null>(null);
	useEffect(() => {
		if (typeof ResizeObserver === "undefined" || !ref.current) return;
		const observer = new ResizeObserver(([entry]) => setWidth(Math.max(268, Math.round(entry.contentRect.width))));
		observer.observe(ref.current);
		return () => observer.disconnect();
	}, []);
	const graph = useMemo(() => layout(block, width, hidden, zoom, focus), [block, width, hidden, zoom, focus]);
	const hit = cursor && graph?.hits.includes(cursor) ? cursor : null;
	function move(event: PointerEvent<SVGSVGElement>) {
		if (!graph) return;
		const rect = event.currentTarget.getBoundingClientRect();
		const x = ((event.clientX - rect.left) * width) / rect.width,
			y = ((event.clientY - rect.top) * height) / rect.height;
		if (x < graph.left || x > graph.right || y < top || y > bottom) {
			setCursor(null);
			return;
		}
		let best = Infinity,
			nearest: Hit | null = null;
		for (const p of graph.hits) {
			const d = (p.x - x) ** 2 + (block.kind === "bar" ? 0 : (p.y - y) ** 2);
			if (d < best) {
				best = d;
				nearest = p;
			}
		}
		setCursor(nearest);
	}
	const bar = block.kind === "bar";
	return (
		<div className={css.plot}>
			<div className={css.legend}>
				{block.series.map((s, i) => (
					<button
						type="button"
						key={`${i}:${s.name}`}
						aria-pressed={!hidden.has(i)}
						onClick={() => {
							const next = new Set(hidden);
							if (!next.delete(i)) next.add(i);
							setHidden(next);
						}}
					>
						<svg width="10" height="10" aria-hidden="true">
							<circle cx="5" cy="5" r="4" fill={palette[i % palette.length]} />
						</svg>
						{s.name || `系列 ${i + 1}`}
					</button>
				))}
			</div>
			<Viewer title={block.title}>
				<svg
					ref={ref}
					className={css.chart}
					viewBox={`0 0 ${width} ${height}`}
					fontFamily="system-ui,sans-serif"
					fontSize="11"
					fill="currentColor"
					role="img"
					aria-label={block.title || "数据图"}
					onPointerMove={move}
					onPointerDown={move}
					onPointerLeave={() => setCursor(null)}
				>
					<title>{block.title}</title>
					{graph ? (
						<>
							<defs>
								<clipPath id={clip}>
									<rect x={graph.left} y={top} width={graph.right - graph.left} height={bottom - top} />
								</clipPath>
							</defs>
							{graph.yticks.map((t) => (
								<g key={t.value}>
									<line
										x1={graph.left}
										x2={graph.right}
										y1={t.pos}
										y2={t.pos}
										stroke="currentColor"
										opacity={t.value === 0 ? 0.56 : 0.14}
									/>
									<text x={graph.left - 7} y={t.pos + 4} textAnchor="end">
										{short(t.label, Math.max(5, Math.floor((graph.left - (block.yLabel ? 24 : 6)) / 7)))}
									</text>
								</g>
							))}
							{graph.xticks.map((t) => (
								<text key={t.value} x={t.pos} y={bottom + 19} textAnchor="middle">
									{short(t.label, block.labels?.length ? 6 : 10)}
								</text>
							))}
							<text transform={`translate(13 ${(top + bottom) / 2}) rotate(-90)`} textAnchor="middle">
								{short(block.yLabel ?? "", 18)}
							</text>
							<text x={(graph.left + graph.right) / 2} y={height - 10} textAnchor="middle">
								{short(block.xLabel ?? "", Math.floor(width / 12))}
							</text>
							<g clipPath={`url(#${clip})`}>
								{graph.paths.map((s) => (
									<g key={s.id} stroke={s.color} fill="none">
										<path
											d={s.marks}
											stroke={bar ? "none" : s.color}
											fill={bar ? s.color : "none"}
											strokeWidth="1.85"
											strokeLinejoin="round"
										/>
										<path d={s.errors} stroke={bar ? "currentColor" : s.color} strokeWidth="1.25" />
										<path
											d={s.dots}
											strokeWidth={block.kind === "scatter" ? 5 : 4}
											strokeLinecap="round"
											opacity=".85"
										/>
									</g>
								))}
							</g>
							{hit && (
								<g data-cursor="" stroke={hit.color}>
									<line x1={hit.x} x2={hit.x} y1={top} y2={bottom} strokeDasharray="3 4" />
									<circle cx={hit.x} cy={hit.y} r="5" fill="none" strokeWidth="2" />
								</g>
							)}
						</>
					) : (
						<text x="50%" y="50%" textAnchor="middle">
							{hidden.size ? "请开启含数据的系列" : "暂无有效数据"}
						</text>
					)}
				</svg>
			</Viewer>
			<div className={css.readout}>
				{hit && graph
					? `${hit.name} · ${block.xLabel || "x"} ${block.labels?.length ? graph.labelMap.get(hit.point[0]) : hit.point[0]} · ${block.yLabel || "y"} ${hit.point[1]}${finite(hit.point[2]) ? ` ± ${error(hit.point)}` : ""}`
					: "悬停查看读数 · 双指或 Ctrl + 滚轮缩放"}
			</div>
			<div className={css.tools}>
				<label>
					横轴 {Number(zoom.toFixed(2))}×
					<input
						aria-label="横轴缩放"
						type="range"
						step="any"
						disabled={!graph}
						min="0"
						max="6"
						value={Math.log2(zoom)}
						onChange={(e) => {
							const next = 2 ** e.currentTarget.valueAsNumber;
							setZoom(next);
							setFocus((p) => Math.max(0.5 / next, Math.min(1 - 0.5 / next, p)));
						}}
					/>
				</label>
				<button
					type="button"
					disabled={zoom === 1}
					onClick={() => {
						setZoom(1);
						setFocus(0.5);
					}}
				>
					横轴复位
				</button>
				<button type="button" disabled={!graph} onClick={() => ref.current && download(ref.current, block, hidden)}>
					导出 SVG
				</button>
				{onCSV && (
					<button type="button" onClick={onCSV}>
						导出 CSV
					</button>
				)}
				{zoom > 1 && (
					<input
						type="range"
						aria-label="横轴位置"
						min={0.5 / zoom}
						max={1 - 0.5 / zoom}
						step="any"
						value={focus}
						onChange={(e) => setFocus(e.currentTarget.valueAsNumber)}
					/>
				)}
			</div>
		</div>
	);
}
