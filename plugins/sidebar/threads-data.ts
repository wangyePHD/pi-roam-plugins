// The Sessions view's data, from T3 Thread (xingkaixin.t3-thread's data.ts, adapted): the selections' rows merged and
// classified into pinned, inbox, working, snoozed and settled; the sessions waiting for the person's answer; the
// writes that settle, snooze, reset (wake or undo) a session and wake expired snoozes and settled sessions that got
// new activity.

import {
	type Context,
	MyMarks,
	type RequestId,
	RequestInbox,
	type SelectionRow,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useSelection } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { disposition, lists, pin, seen, sidebarPlugin, until } from "./plugin.ts";
import { classify, type Facts, type Group, indefinite } from "./triage.ts";

import { useUnread } from "./unread.tsx";
export type Session = SelectionRow<WorkspaceId>;
export const screen = sidebarPlugin.id("rail");
export type Entry = { row: Session; facts: Facts; group: Group; questions: ReadonlySet<string> };
export type Change = "settle" | "reset" | number;

function useQuestions() {
	const hold = useHeld(RequestInbox, {}, ["revision"]);
	const inbox = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, error } = useAction(inbox);
	const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
	useEffect(() => {
		if (!inbox) return;
		let stale = false;
		void overlap(async (ctx) => {
			const ids = new Set<string>();
			let after: RequestId | undefined;
			do {
				const page = await inbox.plain.actionablePage({ limit: 25, ...(after ? { after } : {}) }, ctx);
				if (stale) return;
				for (const item of page.rows) {
					ids.add(item.conversation?.session ?? item.workspace);
					if (item.conversation) ids.add(`${item.conversation.session}:${item.conversation.key}`);
				}
				after = page.next;
			} while (after);
			setWaiting(ids);
		});
		return () => {
			stale = true;
		};
	}, [inbox, inbox?.data.revision, overlap]);
	return { waiting, error };
}

export function useThreads(root: WorkspaceId) {
	const options = { workspace: root, screen };
	const feeds = {
		pinned: useSelection(lists.pinned, options),
		inbox: useSelection(lists.inbox, options),
		working: useSelection(lists.working, options),
		snoozed: useSelection(lists.snoozed, options),
		settled: useSelection(lists.settled, options),
		manual: useSelection(lists.manual, options),
		changed: useSelection(lists.changed, options),
		interrupted: useSelection(lists.interrupted, options),
	};
	const { waiting, error } = useQuestions();
	const marks = useHeld(MyMarks, {}, []);
	const writer = marks.kind === "ready" ? marks.held : undefined;
	const action = useAction(writer);
	const [now, setNow] = useState(Date.now);
	const groups: Record<Group, Entry[]> = { pinned: [], inbox: [], working: [], snoozed: [], settled: [] };
	const unique = new Map<WorkspaceId, Session>();
	const errors = new Set([error, action.error]);
	for (const feed of Object.values(feeds)) {
		if (feed.kind === "ready") for (const row of feed.rows) unique.set(row.row, row);
	}
	for (const extra of [feeds.manual, feeds.changed, feeds.interrupted, marks]) {
		if (extra.kind === "failed") errors.add(extra.error);
	}
	function factsOf(row: Session): Facts {
		return {
			working: row.attention === "working" || row.summary?.run === "busy" || Number(row.summary?.busy) > 0,
			asking: row.attention === "needs-you" || waiting.has(sessionOf(row.row)),
			failed: row.attention === "failed" || row.summary?.run === "failed",
			touched: row.touchedAt,
			pinned: row.marks[pin.name] === true,
			disposition: row.marks[disposition.name],
			until: Number(row.marks[until.name] ?? 0),
			seen: Number(row.marks[seen.name] ?? 0),
		};
	}
	const unreadCounts: Record<Group, number> = { pinned: 0, inbox: 0, working: 0, snoozed: 0, settled: 0 };
	const unreadRows = useUnread(root);
	for (const row of unreadRows) unreadCounts[classify(factsOf(row), now).group]++;
	let first: WorkspaceId | undefined;
	let next = indefinite;
	for (const row of unique.values()) {
		const facts = factsOf(row);
		const { group, clear } = classify(facts, now);
		if (group === "snoozed") next = Math.min(next, facts.until);
		if (clear) first ??= row.row;
		groups[group].push({ row, facts, group, questions: waiting });
	}
	for (const entries of Object.values(groups)) entries.sort((a, b) => b.row.touchedAt - a.row.touchedAt);
	groups.snoozed.sort((a, b) => a.facts.until - b.facts.until);

	useEffect(() => {
		// `now` is read here so the timer is scheduled anew when it moves.
		void now;
		if (next === indefinite) return;
		const refresh = () => setNow(Date.now());
		const timer = setTimeout(refresh, Math.max(0, Math.min(2_147_483_647, next - Date.now())));
		document.addEventListener("visibilitychange", refresh);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [next, now]);

	// Process one return per live update. A failed write must not start a retry loop.
	const { overlap } = action;
	useEffect(() => {
		const id = first;
		if (!id || !writer) return;
		void overlap((ctx) => writer.plain.set({ workspace: id, row: id, mark: disposition.name, value: "active" }, ctx));
	}, [writer, first, overlap]);

	async function change({ row, facts }: Entry, command: Change, ctx: Context) {
		if (!writer) return;
		const put = (mark: string, value: string | number | boolean) =>
			writer.plain.set({ workspace: row.row, row: row.row, mark, value }, ctx);
		// Publish the disposition last, so a partial write cannot hide a session with an old deadline.
		if (command === "settle") {
			if (facts.working || facts.asking) return;
			if (facts.pinned) await put(pin.name, false);
			await put(seen.name, row.touchedAt);
			await put(disposition.name, "settled");
		} else if (command === "reset") {
			await put(disposition.name, "active");
		} else {
			await put(until.name, command);
			await put(disposition.name, "snoozed");
		}
	}
	async function place(id: WorkspaceId, target: Group, touched: number, ctx: Context) {
		if (!writer) return;
		const put = (mark: string, value: string | number | boolean) =>
			writer.plain.set({ workspace: id, row: id, mark, value }, ctx);
		if (target === "pinned") {
			await put(pin.name, true);
			await put(disposition.name, "active");
			return;
		}
		await put(pin.name, false);
		await put(seen.name, touched);
		if (target === "snoozed") await put(until.name, indefinite);
		await put(disposition.name, target === "snoozed" ? "deferred" : target === "settled" ? "filed" : target);
	}
	return { groups, unreadCounts, feeds, errors, change: writer && change, place: writer && place };
}
