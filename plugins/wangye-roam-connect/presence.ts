import type { PersonId, PiRoamPrincipal, Presence, SignInId } from "@earendil-works/pi-roam/v1";
import type { SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import type { Device, WindowHere } from "./contract.ts";

type WindowRef = Presence<typeof WindowHere, PiRoamPrincipal>;
type SessionRef = Presence<typeof SessionPresence, PiRoamPrincipal>;

// Group by the sign-in of each live *reference*, not the principal of a shared remote object.
// A browser can have multiple tabs and several frames per tab. Keep only the sessions
// Pi already admitted for this person's active windows.
export function devicesFor(person: PersonId, windows: readonly WindowRef[], views: readonly SessionRef[]): Device[] {
	const rows = new Map<SignInId, Device>();
	const latest = new Map<SignInId, number>();
	const tabs = new Map<SignInId, Set<string>>();
	for (const { principal: p, params, incarnation } of windows) {
		if (!incarnation || p?.kind !== "person" || p.person !== person || !p.signIn) continue;
		const seen = tabs.get(p.signIn) ?? new Set<string>();
		tabs.set(p.signIn, seen);
		seen.add(incarnation);
		const row = rows.get(p.signIn) ?? { signIn: p.signIn, alias: "", windows: 1, sessions: [] };
		// An old tab may still advertise the old name. A later edit, even clearing the name, takes precedence.
		const changed = Number(params.changed);
		const newer = Number.isSafeInteger(changed) && changed > (latest.get(p.signIn) ?? -1);
		if (newer) latest.set(p.signIn, changed);
		rows.set(p.signIn, { ...row, alias: newer ? params.alias : row.alias, windows: seen.size });
	}
	for (const { principal: p, params, incarnation } of views) {
		if (
			!incarnation ||
			p?.kind !== "person" ||
			p.person !== person ||
			!p.signIn ||
			!tabs.get(p.signIn)?.has(incarnation)
		)
			continue;
		const row = rows.get(p.signIn);
		if (row && !row.sessions.includes(params.session))
			rows.set(p.signIn, { ...row, sessions: [...row.sessions, params.session] });
	}
	return [...rows.values()];
}
