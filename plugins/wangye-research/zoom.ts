export type Point = { x: number; y: number };
export type Pose = Point & { z: number };
export type Bounds = { w: number; h: number; width: number; height: number };
export type Frame = Bounds & Pose;
export type Saved = { zoom: number; cx: number; cy: number };
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export const limit = (n: number) => clamp(n, 0.25, 16);
export const fit = (b: Bounds) => Math.min(b.w / b.width, b.h / b.height);
function edge(offset: number, viewport: number, content: number) {
	return content <= viewport ? (viewport - content) / 2 : clamp(offset, viewport - content, 0);
}
export function bounded(b: Bounds, p: Pose): Pose {
	const z = limit(p.z),
		k = z * fit(b);
	return { z, x: edge(p.x, b.w, b.width * k), y: edge(p.y, b.h, b.height * k) };
}
// Pixel positions in viewport coordinates. The same document point stays beneath a moving midpoint.
export function around(b: Bounds, p: Pose, z: number, from: Point, to = from): Pose {
	const k = limit(z) / p.z;
	return bounded(b, { z, x: to.x - (from.x - p.x) * k, y: to.y - (from.y - p.y) * k });
}
export function save(b: Bounds, p: Pose): Saved {
	const k = fit(b) * p.z;
	return { zoom: p.z, cx: (b.w / 2 - p.x) / (b.width * k), cy: (b.h / 2 - p.y) / (b.height * k) };
}
export function restore(b: Bounds, old?: Saved): Pose {
	const z = old?.zoom ?? 1,
		k = fit(b) * z;
	return bounded(b, { z, x: b.w / 2 - b.width * k * (old?.cx ?? 0.5), y: b.h / 2 - b.height * k * (old?.cy ?? 0.5) });
}
// Ephemeral, per webview. No URLs, file contents, or browser storage.
const memory = new Map<string, Saved | number>();
export function remember(key: string, value: Saved | number) {
	if (!key) return;
	memory.delete(key);
	memory.set(key, value);
	if (memory.size > 160) memory.delete(memory.keys().next().value!);
}
export function recall(key: string) {
	return memory.get(key);
}
export function crop(f: Frame, dpr: number) {
	const k = f.z * fit(f);
	const w = f.width * k,
		h = f.height * k;
	const left = Math.max(0, -f.x - 64),
		top = Math.max(0, -f.y - 64);
	const width = Math.min(w, f.w - f.x + 64) - left,
		height = Math.min(h, f.h - f.y + 64) - top;
	const density = Math.min(dpr, 3, 4096 / Math.max(width, height), Math.sqrt(5500000 / (width * height)));
	return { left, top, width, height, density, w, h };
}
