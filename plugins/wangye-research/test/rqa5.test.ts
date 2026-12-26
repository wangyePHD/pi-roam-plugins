import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFeed } from "../feed.ts";
import type { Point } from "../types.ts";

for (const format of ["csv", "jsonl"]) {
	const csv = format === "csv";
	test(`${format} 十万行：降序负坐标、独立缺测、逐桶峰谷与端点`, (t) => {
		const lines = csv ? ["x,a,b"] : [];
		const expected: [number, number][][] = [[], []];
		for (let i = 0; i < 100000; i++) {
			const x = -i - 1,
				a = i % 11 === 3 ? null : -1 - ((i * 79) % 503),
				b = i % 7 === 4 ? null : ((i * 37) % 701) - 350;
			lines.push(csv ? [x, a, b].join(",") : JSON.stringify({ x, a, b }));
			if (a !== null) expected[0].push([x, a]);
			if (b !== null) expected[1].push([x, b]);
		}
		lines.push(csv ? "-100001,999999" : '{"x":-100001,"a":999999,');
		const data = lines.join("\n");
		const start = performance.now();
		const result = parseFeed(data, "line", "");
		const ms = performance.now() - start;
		t.diagnostic(`${format}: ${ms.toFixed(1)} ms`);
		assert.ok(ms < 5000);
		assert.equal(result.kind, "line");
		assert.equal(result.series.length, 2);
		for (const [j, source] of expected.entries()) {
			const points: Point[] = result.series[j].points;
			assert.ok(points.length <= 10000);
			const oracle = [source[0]];
			const boundary = (k: number) => 1 + Math.ceil((k * (source.length - 2)) / 4999);
			for (let k = 0; k < 4999; k++) {
				const bucket = source.slice(boundary(k), boundary(k + 1));
				const ys = bucket.map((p) => p[1]);
				const low = Math.min(...ys),
					high = Math.max(...ys);
				oracle.push(...bucket.filter(([, y]) => y === low || y === high));
			}
			oracle.push(source[source.length - 1]);
			assert.deepEqual(points, oracle);
		}
	});
	test(`${format} 空坐标、负小数、零值、未闭合尾行`, () => {
		const data = csv
			? 'x,y\n,-9\n-3, \n-2,-.5e1\n-1,0\n0,"999'
			: '[null,-9]\n[-3,null]\n[-2,"-.5e1"]\n[-1,0]\n[0,999';
		const result = parseFeed(data, "scatter", "");
		assert.equal(result.kind, "scatter");
		assert.deepEqual(
			result.series.map((s) => s.points),
			[
				[
					[-2, -5],
					[-1, 0],
				],
			],
		);
	});
}
test("JSONL 首行坏记录后仍读取完整对象", () => {
	const result = parseFeed('broken\n{"x":1,"y":-9}\n{"x":2,"y":0}', "line", "");
	assert.equal(result.kind, "line");
	assert.deepEqual(
		result.series.map((s) => s.points),
		[
			[
				[1, -9],
				[2, 0],
			],
		],
	);
});
