import type { Item } from "./types.ts";
export function dayKey(d: Date) {
	return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
// Calendar days, not fixed 24h windows: daylight-saving boundaries must not shift a bar.
export function timeline(rows: Pick<Item, "updated" | "archived">[], days: 7 | 30, now = new Date()) {
	const counts = new Map<string, number>();
	for (const r of rows) {
		if (r.archived || r.updated > now.getTime()) continue;
		const key = dayKey(new Date(r.updated));
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return Array.from({ length: days }, (_, i) => {
		const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1 + i);
		const key = dayKey(date);
		return { key, label: `${date.getMonth() + 1}/${date.getDate()}`, n: counts.get(key) ?? 0 };
	});
}
