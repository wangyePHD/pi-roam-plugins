import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { validate } from "../../wangye-research/validate.ts";
import type { Job, Stats } from "../protocol.ts";
import { makeBlocks, readStats } from "../stats.ts";

function fixture(t: TestContext) {
	const work = mkdtempSync(join(tmpdir(), "qa7-"));
	t.after(() => rmSync(work, { recursive: true, force: true }));
	mkdirSync(join(work, ".auto"));
	const file = join(work, ".auto", "log.jsonl");
	return {
		work,
		file,
		read(data: string) {
			writeFileSync(file, data);
			return readStats(work);
		},
	};
}
function board(stats: Stats, overrides: Partial<Job> = {}) {
	const job: Job = {
		id: "qa7",
		mode: "research",
		state: "running",
		started: 0,
		updated: 120000,
		work: "",
		model: "",
		cost: 2,
		tokens: 5,
		minutes: 1,
		budget: 1,
		reason: "",
		answer: "",
		...overrides,
	};
	const blocks = makeBlocks(job, stats);
	validate(blocks);
	const wire = JSON.stringify(blocks);
	assert.ok(Buffer.byteLength(wire) <= 2900000);
	validate(JSON.parse(wire));
	return blocks;
}
const header = {
	type: "config",
	name: "session",
	metricName: "quality",
	metricUnit: "%",
	bestDirection: "higher",
	selectionStrategy: "pareto",
	maxIterations: 20,
};

test("2.4.0 untyped runs, config changes, raw statuses and control events", (t) => {
	const { read } = fixture(t);
	const run = {
		run: 1,
		metric: 0,
		metrics: { latency: 55 },
		commit: "1234567890abcdef",
		description: "基线",
		status: "keep",
		timestamp: 1700000000000,
		confidence: null,
		asi: { hypothesis: "private-note" },
	};
	const entries = [
		header,
		run,
		{ type: "ignore", run: 1, reason: "noise" },
		{ type: "unignore", run: 1 },
		{ type: "config", resetBaseline: false, maxIterations: 30 },
		{ ...run, run: 2, status: "checks_failed", metric: -2 },
	];
	const stats = read(entries.map((e) => JSON.stringify(e)).join("\r\n"));
	assert.deepEqual([stats.name, stats.unit, stats.direction, stats.total], ["quality", "%", "higher", 2]);
	const blocks = board(stats);
	assert.doesNotMatch(JSON.stringify(blocks), /private-note|latency/);
	const line = blocks.find((b) => b.kind === "line");
	assert.ok(line?.kind === "line");
	assert.deepEqual(line.series, [
		{
			name: "quality",
			points: [
				[1, 0],
				[2, -2],
			],
		},
	]);
	assert.deepEqual(blocks.find((b) => b.kind === "table")?.rows, [
		[2, "checks_failed", -2, "基线", "1234567890ab"],
		[1, "keep", 0, "基线", "1234567890ab"],
	]);
	const next = read(
		[
			...entries,
			{ ...header, metricName: "latency", metricUnit: "ms", bestDirection: "lower" },
			{ ...run, run: 3, metric: 42 },
		]
			.map((e) => JSON.stringify(e))
			.join("\n"),
	);
	assert.deepEqual(
		[next.total, next.name, next.unit, next.direction, next.rows.map((r) => r.run)],
		[3, "latency", "ms", "lower", [3]],
	);
	board(next);
});

test("unsafe run IDs, forged controls, overflow and truncated tail cannot inject blocks", (t) => {
	const { read, file, work } = fixture(t);
	const stats = read(
		[
			"[]",
			"false",
			'{"run":-1}',
			'{"run":1.5}',
			'{"run":9007199254740992}',
			'{"type":"feed","run":3,"metricName":"bad"}',
			'{"run":4,"metric":-1e999,"description":{"kind":"image"},"__proto__":{"metricName":"bad"}}',
			JSON.stringify({ run: 5, metric: "1", status: "a\0b", description: "x\u001by\nz", commit: [] }),
			'{"run":6,"metric":1',
		].join("\n"),
	);
	assert.equal(stats.total, 2);
	assert.deepEqual(stats.rows, [
		{ run: 4, metric: null, status: "", description: "", commit: "" },
		{ run: 5, metric: null, status: "a b", description: "x y z", commit: "" },
	]);
	assert.deepEqual(
		board(stats).map((b) => b.kind),
		["progress", "progress", "metric", "metric", "table"],
	);
	linkSync(file, join(work, "alias"));
	assert.equal(readStats(work).total, 0);
});

test("finite extremes survive JSON and invalid limits never become progress blocks", (t) => {
	const { read } = fixture(t);
	const stats = read(
		[Number.MIN_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE]
			.map((metric, i) => JSON.stringify({ run: i === 2 ? Number.MAX_SAFE_INTEGER : i, metric }))
			.join("\n"),
	);
	const blocks = board(stats, { started: 100, updated: 0, cost: -5, budget: Number.MIN_VALUE });
	const chart = blocks.find((b) => b.kind === "line");
	assert.ok(chart?.kind === "line");
	assert.deepEqual(chart.series[0]?.points, [
		[0, Number.MIN_VALUE],
		[1, -Number.MAX_VALUE],
		[Number.MAX_SAFE_INTEGER, Number.MAX_VALUE],
	]);
	assert.deepEqual(
		blocks.filter((b) => b.kind === "progress").map((b) => b.current),
		[0, 0],
	);
	for (const limit of [0, -1, Infinity, NaN])
		assert.equal(
			board(stats, { minutes: limit, budget: limit }).some((b) => b.kind === "progress"),
			false,
		);
	assert.deepEqual(
		board(read(""), { cost: Infinity, updated: NaN }).map((b) => b.kind),
		["text", "metric"],
	);
});

test("byte-based line limit and maximal table payload", (t) => {
	const { read } = fixture(t);
	const base = JSON.stringify({ run: 1, description: "测" });
	const exact = base.padEnd(base.length + 65536 - Buffer.byteLength(base));
	assert.deepEqual(
		read(`${exact}\n${exact.replace("1", "2")} \n`).rows.map((r) => r.run),
		[1],
	);
	const long = "测".repeat(1024);
	const stats = read(
		[
			JSON.stringify({ ...header, metricName: long, metricUnit: long }),
			...Array.from({ length: 101 }, (_, run) =>
				JSON.stringify({ run, metric: run, status: long, description: long, commit: long }),
			),
		].join("\n"),
	);
	assert.deepEqual(
		[stats.total, stats.name.length, stats.unit.length, stats.rows.length, stats.rows[0]?.run],
		[101, 96, 32, 80, 21],
	);
	for (const row of stats.rows)
		assert.deepEqual([row.status.length, row.description.length, row.commit.length], [32, 320, 64]);
	assert.equal(board(stats).find((b) => b.kind === "table")?.rows.length, 80);
});

for (const partial of [true, false])
	test(`4 MiB tail starts with ${partial ? "a forged suffix" : "a complete record"}`, (t) => {
		const { read } = fixture(t);
		const first = '{"run":7,"metric":1}\n';
		const last = '{"run":8,"metric":2}\n';
		const tail = `${first}${"x".repeat(4 * 1024 * 1024 - first.length - last.length - 1)}\n${last}`;
		const stats = read(`${JSON.stringify(header)}\n${partial ? "garbage" : ""}${tail}`);
		assert.equal(stats.name, "quality");
		assert.deepEqual(
			stats.rows.map((r) => r.run),
			partial ? [8] : [7, 8],
		);
		assert.equal(stats.total, partial ? 1 : 2);
		board(stats);
	});
