import type { ReactNode } from "react";
import css from "./matrix.module.css";
import type { Box, Matrix } from "./types.ts";
import { Viewer } from "./viewer.tsx";

const primary = "var(--semantic-color-text-primary, #182337)";
const secondary = "var(--semantic-color-text-secondary, #526176)";
const width = 440;

function Frame({ title, w = width, h, children }: { title: string; w?: number; h: number; children: ReactNode }) {
	return (
		<svg
			xmlns="http://www.w3.org/2000/svg"
			className={w === width ? css.fit : undefined}
			width={w}
			height={h}
			viewBox={`0 0 ${w} ${h}`}
			role="img"
			fontFamily="system-ui, sans-serif"
			fontSize={13}
			fill={secondary}
			textAnchor="middle"
		>
			<title>{title}</title>
			<rect width={w} height={h} fill="var(--semantic-color-background-canvas, #fff)" />
			{children}
		</svg>
	);
}
function compact(n: number) {
	const short = String(Number(n.toPrecision(3)));
	return short.length > 9 || short.includes("Infinity") ? n.toExponential(2) : short;
}
function shorten(s: string, n = 5) {
	const chars = Array.from(s);
	return chars.length > n ? `${chars.slice(0, n - 1).join("")}…` : s;
}
function fraction(n: number, min: number, max: number) {
	if (min === max) return 0.5;
	const span = max - min;
	return Number.isFinite(span) ? (n - min) / span : (n / 2 - min / 2) / (max / 2 - min / 2);
}
function empty() {
	return <div className={css.empty}>暂无有效数值</div>;
}
const ramp = ["#302758", "#354481", "#285f93", "#167a97", "#169499", "#44af94", "#81c887", "#c0dc79", "#fae980"];
function Heatmap({ block }: { block: Matrix }) {
	let min = Infinity,
		max = -Infinity,
		count = 0;
	for (const row of block.values) {
		count = Math.max(count, row.length);
		for (const n of row)
			if (Number.isFinite(n)) {
				min = Math.min(min, n);
				max = Math.max(max, n);
			}
	}
	if (min === Infinity) return empty();
	const w = Math.max(width, 88 + count * 40),
		dx = (w - 88) / count;
	const dy = Math.min(52, dx),
		bottom = 32 + dy * block.values.length;
	const columns = Array.from({ length: count }, (_, i) => block.columns?.[i] || String(i + 1));
	return (
		<Frame title={block.title} w={w} h={bottom + 48}>
			{columns.map((name, i) => (
				<text key={`col-${i * dx}`} x={80 + (i + 0.5) * dx} y={21}>
					<title>{name}</title>
					{shorten(name, Math.floor(dx / 14))}
				</text>
			))}
			{block.values.map((row, i) => {
				const name = block.rows?.[i] || String(i + 1),
					y = 32 + dy * i;
				return (
					<g key={`row-${y}`} transform={`translate(0 ${y})`}>
						<text x={70} y={dy / 2 + 5} textAnchor="end">
							<title>{name}</title>
							{shorten(name)}
						</text>
						{columns.map((col, j) => {
							const n = row[j],
								valid = Number.isFinite(n),
								index = valid ? Math.round(fraction(n, min, max) * (ramp.length - 1)) : 0;
							const label = valid ? compact(n) : "—";
							return (
								<g key={`cell-${dx * j}`} className={css.cell} transform={`translate(${80 + j * dx} 0)`}>
									<title>{`${name} · ${col}：${valid ? n : "缺失"}`}</title>
									<rect
										x={2}
										y={2}
										rx={4}
										width={dx - 4}
										height={dy - 4}
										fill={valid ? ramp[index] : secondary}
										opacity={valid ? 1 : 0.1}
									/>
									{label.length * 7 + 8 <= dx && (
										<text
											pointerEvents="none"
											fontSize={12}
											x={dx / 2}
											y={dy / 2 + 4}
											fill={!valid ? secondary : index < 4 ? "#fff" : "#091e29"}
										>
											{label}
										</text>
									)}
								</g>
							);
						})}
					</g>
				);
			})}
			<g transform={`translate(${w / 2} ${bottom + 24})`}>
				{min === max ? (
					<>
						<rect x={-54} y={-6} width={20} height={12} rx={3} fill={ramp[4]} />
						<text x={12} y={5}>
							{compact(min)}
						</text>
					</>
				) : (
					<>
						<text x={-119} textAnchor="end" y={5}>
							{compact(min)}
						</text>
						{ramp.map((color, i) => (
							<rect key={color} x={-108 + i * 24} y={-6} width={24} height={12} fill={color} />
						))}
						<text x={119} textAnchor="start" y={5}>
							{compact(max)}
						</text>
					</>
				)}
			</g>
		</Frame>
	);
}

// Linear sample quantiles (R-7); whiskers terminate at observed values inside the Tukey fences.
function summarize(values: number[]) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (!sorted.length) return null;
	function quantile(p: number) {
		const pos = (sorted.length - 1) * p,
			i = Math.floor(pos),
			t = pos - i;
		const a = sorted[i],
			b = sorted[Math.ceil(pos)];
		return a === b ? a : Math.sign(a) === Math.sign(b) ? a + (b - a) * t : a * (1 - t) + b * t;
	}
	const q1 = quantile(0.25),
		median = quantile(0.5),
		q3 = quantile(0.75),
		margin = 1.5 * (q3 - q1);
	const low = sorted.find((n) => n >= q1 - margin)!,
		high = sorted.findLast((n) => n <= q3 + margin)!;
	const outliers = sorted.filter((n) => n < low || n > high);
	return { five: [sorted[0], q1, median, q3, sorted[sorted.length - 1]], low, high, outliers };
}
function Boxes({ block }: { block: Box }) {
	const groups = block.groups.map(({ name, values }) => ({ name, stats: summarize(values) }));
	let min = Infinity,
		max = -Infinity;
	for (const { stats } of groups)
		if (stats) {
			min = Math.min(min, stats.five[0]);
			max = Math.max(max, stats.five[4]);
		}
	if (min === Infinity) return empty();
	const x = (n: number) => 24 + 392 * fraction(n, min, max);
	const bottom = groups.length * 100 + 32;
	return (
		<Frame title={block.title} h={bottom + 28}>
			{["最小值", "Q1", "中位数", "Q3", "最大值"].map((label, i) => (
				<text key={label} x={44 + i * 88} y={20}>
					{label}
				</text>
			))}
			{groups.map(({ name, stats }, i) => {
				const y = i * 100 + 32;
				return (
					<g key={`group-${y}`} transform={`translate(0 ${y})`}>
						<line x1={8} x2={432} stroke={secondary} opacity={0.2} />
						<text x={12} textAnchor="start" y={21} fill={primary} fontWeight={600}>
							<title>{name}</title>
							{shorten(name, 21)}
						</text>
						{stats ? (
							<>
								<text x={428} textAnchor="end" y={21}>
									离群 {stats.outliers.length}
								</text>
								<g transform="translate(0 49)">
									<title>{`下须 ${stats.low} · Q1 ${stats.five[1]} · 中位数 ${stats.five[2]} · Q3 ${stats.five[3]} · 上须 ${stats.high}`}</title>
									<path
										d={`M${x(stats.low)} -7v14m0 -7H${x(stats.high)}m0 -7v14`}
										fill="none"
										stroke={secondary}
										strokeWidth={1.5}
									/>
									<rect
										x={x(stats.five[1])}
										y={-13}
										width={x(stats.five[3]) - x(stats.five[1])}
										height={26}
										rx={3}
										stroke="#169499"
										fill="#169499"
										fillOpacity={0.3}
									/>
									<line
										x1={x(stats.five[2])}
										x2={x(stats.five[2])}
										y1={-14}
										y2={14}
										stroke={primary}
										strokeWidth={3}
									/>
									{Array.from(new Set(stats.outliers), (n) => (
										<circle key={n} cx={x(n)} r={4} fill="#df7642">
											<title>{`离群值：${n}`}</title>
										</circle>
									))}
								</g>
								{stats.five.map((n, j) => (
									<text key={`value-${88 * j}`} x={44 + 88 * j} y={87} fontSize={12} fill={primary}>
										<title>{n}</title>
										{compact(n)}
									</text>
								))}
							</>
						) : (
							<text x={220} y={58}>
								暂无有效数值
							</text>
						)}
					</g>
				);
			})}
			<text y={bottom + 12} fontSize={12}>
				共用数轴 · 须线范围为 1.5 倍四分位距内的观测值
			</text>
		</Frame>
	);
}
export function MatrixPlot({ block }: { block: Matrix | Box }) {
	return (
		<div className={css.plot}>
			<Viewer title={block.title} kind="matrix">
				{block.kind === "box" ? <Boxes block={block} /> : <Heatmap block={block} />}
			</Viewer>
		</div>
	);
}
