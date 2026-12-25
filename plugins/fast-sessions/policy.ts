import type { SessionId } from "@earendil-works/pi-roam/v1";
export const hoverMs = 65;
export const lifetime = 120_000;
export type Visit = { id: SessionId; until: number; hint: boolean };
export function prune(list: Visit[], now: number, active?: SessionId, live?: ReadonlySet<SessionId>) {
	const next = list.filter((v) => v.until > now && v.id !== active && (!live || live.has(v.id)));
	return next.length === list.length ? list : next;
}
// Speculation never displaces a real visit or extends its TTL.
export function touch(list: Visit[], id: SessionId, now: number, hint = false): Visit[] {
	const current = prune(list, now);
	if (hint && current.some((v) => v.id === id)) return current;
	const recent = current.filter((v) => !v.hint && v.id !== id).slice(0, hint ? 3 : 2);
	return [{ id, until: now + (hint ? 5000 : lifetime), hint }, ...recent];
}
export function budget() {
	const seen = new Map<string, number>();
	return (id: string, now: number) => {
		for (const [key, time] of seen) if (now - time >= 30_000) seen.delete(key);
		if (seen.has(id) || seen.size >= 3) return false;
		seen.set(id, now);
		return true;
	};
}
