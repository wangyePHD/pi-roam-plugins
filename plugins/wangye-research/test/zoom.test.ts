import assert from "node:assert/strict";
import { test } from "node:test";
import { around, bounded, crop, fit, recall, remember, restore, save } from "../zoom.ts";

const box = { w: 860, h: 500, width: 1720, height: 1000 };
test("连续缩放以移动中点为锚，回缩不漂移", () => {
	const initial = restore(box);
	const a = { x: 241, y: 176 },
		b = { x: 272, y: 224 };
	const pose = around(box, initial, 2.781, a, b);
	assert.ok(Math.abs((b.x - pose.x) / pose.z - a.x) < 1e-7);
	assert.ok(Math.abs((b.y - pose.y) / pose.z - a.y) < 1e-7);
	assert.deepEqual(around(box, pose, 1, b, a), initial);
	const r = restore(box, save(box, pose));
	assert.ok(Math.hypot(pose.x - r.x, pose.y - r.y) < 1e-7);
});
test("窄栏、横竖屏、放大 16 倍：拖动边界与高清画布上限", () => {
	for (const w of [180, 360, 820, 1385, 2960, 5400]) {
		for (const width of [210, 420, 4096])
			for (const height of [100, 900, 7200]) {
				const b = { w, h: 680, width, height };
				for (const z of [0.01, 0.25, 1, 1.25, 3, 10, 16, 22]) {
					const p = bounded(b, { x: -100000, y: 100000, z });
					assert.ok(p.z >= 0.25 && p.z <= 16);
					const scale = p.z * fit(b);
					if (width * scale > w) assert.ok(Math.abs(p.x + width * scale - w) < 1e-6);
					const a = crop({ ...b, ...p }, 4);
					assert.ok(a.width > 0 && a.height > 0 && a.width * a.height * a.density ** 2 <= 5500001);
				}
			}
	}
});
test("阅读位置按会话隔离，超出内存上限淘汰", () => {
	remember("session-a", 5);
	assert.equal(recall("session-b"), undefined);
	for (let i = 0; i < 161; i++) remember(String(i), 1);
	assert.equal(recall("session-a"), undefined);
});
