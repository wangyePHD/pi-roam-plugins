import type { Item } from "./plugin.ts";
// Local calendar boundaries, not fixed 24-hour intervals (DST).
export function midnight(time: number, offset = 0) {
	const d = new Date(time);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
}
export function dayKey(time: number) {
	const d = new Date(time);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function byDay(items: Item[]) {
	const map = new Map<number, Item[]>();
	for (const item of items) {
		const key = midnight(item.done || item.created);
		const rows = map.get(key);
		if (rows) rows.push(item);
		else map.set(key, [item]);
	}
	return [...map].sort(([a], [b]) => b - a);
}
