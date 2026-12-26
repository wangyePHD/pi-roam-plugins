import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Device } from "../device.ts";
import { empty } from "../engine.ts";
import { persist } from "../journal.ts";

const home = mkdtempSync(join(tmpdir(), "memory-bench-"));
const d = new Device(home, "owner", () => true, false);
try {
	d.identify("project", "demo");
	const v = empty();
	for (let i = 0; i < 3000; i++) {
		v.rows.push({
			anchor: "demo",
			history: [],
			current: {
				id: crypto.randomUUID(),
				scope: "project",
				text: `项目使用 Redis 缓存，实验编号 ticket${i}，分组 group${i % 37}，记录性能和内存。`,
				source: "sample",
				updated: Date.now(),
				revision: 1,
				pinned: false,
				archived: false,
			},
		});
	}
	persist(d.root, empty(), v);
	const run = (n: number) =>
		d.run(
			{ session: `s${n % 4}`, project: "project", worker: true },
			{ op: "recall", automatic: true, text: `ticket${n} 缓存` },
			() => true,
		);
	const now = () => performance.now();
	const cold = now();
	const r = await run(0);
	console.log("cold vault + rank ms", now() - cold, "selected", r.items.length);
	for (let i = 0; i < 5; i++) {
		if (now() - cold > 10000) throw Error("warmup timeout");
		const next = await run(i);
		if (next.error) {
			await new Promise((r) => setTimeout(r, 100));
			i--;
		}
	}
	console.log("ready ms", now() - cold);
	for (const count of [1, 4]) {
		const times = [];
		for (let j = 0; j < 60; j++) {
			const start = now();
			const replies = await Promise.all(Array.from({ length: count }, (_, i) => run(j + i)));
			if (replies.some((r) => r.error || !r.items.length)) throw Error("empty recall");
			times.push(now() - start);
		}
		times.sort((a, b) => a - b);
		console.log("warm batch", count, "p50", times[29], "p95", times[56]);
	}
} finally {
	d.stop();
	rmSync(home, { force: true, recursive: true });
}
