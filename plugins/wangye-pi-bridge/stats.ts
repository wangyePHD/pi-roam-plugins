import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Job, Stats } from "./protocol.ts";

const windowBytes = 4 * 1024 * 1024;
const maxLine = 65536;

function text(value: unknown, limit: number) {
	return typeof value === "string"
		? value
				.slice(0, limit)
				.replace(/\p{Cc}/gu, " ")
				.trim()
		: "";
}

function consume(stats: Stats, chunk: Buffer, headerOnly = false) {
	for (let start = 0; start < chunk.length; ) {
		const end = chunk.indexOf(10, start);
		const line = chunk.subarray(start, end < 0 ? chunk.length : end);
		start = end < 0 ? chunk.length : end + 1;
		if (!line.length || line.length > maxLine) continue;
		let e: Record<string, unknown>;
		try {
			e = JSON.parse(line.toString());
		} catch {
			continue;
		}
		if (!e || typeof e !== "object" || Array.isArray(e)) continue;
		const config = e.type === "config";
		if (
			!config &&
			(headerOnly ||
				(e.type !== undefined && e.type !== "run") ||
				typeof e.run !== "number" ||
				!Number.isSafeInteger(e.run) ||
				e.run < 0)
		)
			continue;
		const name = text(e.metricName, 96) || stats.name;
		const unit = typeof e.metricUnit === "string" ? text(e.metricUnit, 32) : stats.unit;
		const direction = config ? e.bestDirection : e.direction;
		// A single axis cannot represent measurements with different names or units.
		if (name !== stats.name || unit !== stats.unit) stats.rows = [];
		stats.name = name;
		stats.unit = unit;
		if (direction === "higher" || direction === "lower") stats.direction = direction;
		if (config || typeof e.run !== "number") continue;
		stats.total++;
		stats.rows.push({
			run: e.run,
			metric: typeof e.metric === "number" && Number.isFinite(e.metric) ? e.metric : null,
			status: text(e.status, 32),
			description: text(e.description, 320),
			commit: text(e.commit, 64),
		});
		if (stats.rows.length > 80) stats.rows.shift();
	}
}

function range(fd: number, offset: number, length: number) {
	const buf = Buffer.alloc(length);
	const count = readSync(fd, buf, 0, length, offset);
	return buf.subarray(0, count);
}

/** total counts valid run records in the bounded tail, before the 80-row display cap. */
export function readStats(work: string): Stats {
	const stats: Stats = { name: "metric", unit: "", direction: "lower", total: 0, rows: [] };
	try {
		const dir = join(work, ".auto");
		const path = join(dir, "log.jsonl");
		if (!lstatSync(work).isDirectory() || !lstatSync(dir).isDirectory()) return stats;
		const before = lstatSync(path);
		if (!before.isFile() || before.nlink !== 1) return stats;
		const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const info = fstatSync(fd);
			if (
				!info.isFile() ||
				info.dev !== before.dev ||
				info.ino !== before.ino ||
				info.nlink !== 1 ||
				!lstatSync(dir).isDirectory() ||
				!lstatSync(work).isDirectory()
			)
				return stats;
			const offset = Math.max(0, info.size - windowBytes);
			if (offset) {
				const header = range(fd, 0, maxLine);
				consume(stats, header.subarray(0, header.lastIndexOf(10) + 1), true);
			}
			const tail = range(fd, offset, info.size - offset);
			const aligned = !offset || range(fd, offset - 1, 1)[0] === 10;
			const first = aligned ? 0 : tail.indexOf(10) + 1;
			if (aligned || first) consume(stats, tail.subarray(first));
		} finally {
			closeSync(fd);
		}
	} catch {
		/* The mirror may not exist yet or may be replaced during a read. */
	}
	return stats;
}

export function makeBlocks(job: Job, stats: Stats): unknown[] {
	const blocks: unknown[] = [];
	const elapsed = Math.max(0, (job.updated - job.started) / 60000);
	const usage = `${job.state} · 已用 ${elapsed.toFixed(1)} 分钟 · $${job.cost.toFixed(4)} · ${job.tokens} tokens`;
	if (job.minutes > 0 && Number.isFinite(job.minutes) && Number.isFinite(elapsed))
		blocks.push({
			kind: "progress",
			title: "研究时限（分钟）",
			current: Math.min(elapsed, job.minutes),
			total: job.minutes,
			note: usage,
		});
	else blocks.push({ kind: "text", title: "任务概览", text: usage });
	if (job.budget > 0 && Number.isFinite(job.budget) && Number.isFinite(job.cost))
		blocks.push({
			kind: "progress",
			title: "预算使用（美元）",
			current: Math.max(0, Math.min(job.cost, job.budget)),
			total: job.budget,
			note: `上限 $${job.budget}`,
		});
	const { rows, total, unit, direction } = stats;
	const name = stats.name.trim() || "主指标";
	const label = unit ? `${name}（${unit}）` : name;
	const last = rows.at(-1);
	blocks.push({
		kind: "metric",
		title: "日志窗口内实验",
		value: total,
		unit: "次",
		note: last ? `最近 #${last.run} · ${last.status || "未标注"}` : "等待实验记录",
	});
	if (!last) return blocks;
	blocks.push({
		kind: "metric",
		title: `最近一次 · ${name}`,
		value: last.metric ?? "—",
		unit,
		note: direction === "higher" ? "目标：越高越好" : direction === "lower" ? "目标：越低越好" : "原始记录",
	});
	const points = rows.flatMap((r) => (r.metric === null ? [] : [[r.run, r.metric]]));
	if (points.length)
		blocks.push({
			kind: "line",
			title: "实验趋势 · 原始读数",
			xLabel: "实验序号",
			yLabel: label,
			series: [{ name, points }],
		});
	blocks.push({
		kind: "table",
		title: `最近 ${rows.length} 次 · ${name}`,
		columns: ["序号", "原始状态", label, "实验说明", "提交"],
		rows: rows.map((r) => [r.run, r.status || "—", r.metric ?? "—", r.description, r.commit.slice(0, 12)]).reverse(),
	});
	return blocks;
}
