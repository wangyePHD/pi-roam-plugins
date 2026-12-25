// Read committed main-conversation entries only. Never mount the transcript or call its read marker.
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, type EntriesPage, type EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { type EntryRecord, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";

export type Excerpt = { text?: string; tokens?: number; model?: string };
export function excerpt(items: readonly EntryRecord[]): Excerpt {
	const result: Excerpt = {};
	let compacted = false;
	for (let i = items.length - 1; i >= 0; i--) {
		const entry = items[i];
		if (!entry) continue;
		if (entry.head !== undefined) compacted = true;
		if (entry.kind !== "pi.assistant") continue;
		const m = entry.model?.[0];
		if (m?.role !== "assistant" || ["aborted", "error", "deferred"].includes(m.stopReason)) continue;
		if (!compacted && !result.tokens && m.usage) {
			const u = m.usage;
			const total = u.totalTokens || u.input + u.output + u.cacheRead + u.cacheWrite;
			if (total > 0) {
				result.tokens = total;
				result.model = m.model;
			}
		}
		if (m.content.some((p) => p.type === "toolCall")) continue;
		const text = m.content
			.flatMap((p) => (p.type === "text" ? [p.text] : []))
			.join("\n")
			.trim();
		if (text) {
			result.text = text.slice(0, 1800);
			break;
		}
	}
	return result;
}
// Descending requests return each page newest last. Bound reads during a long chain of tools.
async function recent(entries: (q: EntriesQuery, ctx: Context) => Promise<EntriesPage>, ctx: Context) {
	let items: EntryRecord[] = [];
	for (const limit of [12, 32, 48]) {
		const before = items[0]?.id;
		const page = await entries(
			{ order: "descending", limit, ...(before ? { maxEntry: (before - 1) as EntryRecord["id"] } : {}) },
			ctx,
		);
		items = [...(page.items as EntryRecord[]), ...items];
		const result = excerpt(items);
		if (result.text || !page.more || !page.items.length || (items[0]?.id ?? 0) <= 1 || ctx.abortSignal?.aborted)
			return result;
	}
	return excerpt(items);
}
// Short, bounded, in-memory cache scoped to the mounted sidebar. Read permission is checked before reuse.
export type PreviewCache = Map<string, { expires: number; value: Promise<Excerpt | string | undefined> }>;
function useCached<T extends Excerpt | string>(
	cache: PreviewCache,
	key: string | undefined,
	load: (ctx: Context) => Promise<T>,
	ttl: number,
) {
	const { overlap } = useAction();
	const fetcher = useRef(load);
	fetcher.current = load;
	const [answer, set] = useState<{ key: string; value: T }>();
	useEffect(() => {
		if (!key) return;
		let active = true;
		const item = cache.get(key);
		let value = item?.value;
		if (!item || item.expires <= Date.now()) {
			const read = fetcher.current;
			value = overlap(read).then((r) => (r.kind === "done" ? r.value : undefined));
			cache.set(key, { expires: Date.now() + ttl, value });
			if (cache.size > 32) cache.delete(cache.keys().next().value ?? "");
		}
		void value?.then((data) => {
			if (active && data !== undefined) set({ key, value: data as T });
		});
		return () => {
			active = false;
		};
	}, [key, cache, overlap, ttl]);
	return key && answer?.key === key ? answer.value : undefined;
}
export function useExcerpt(
	cache: PreviewCache,
	session: SessionId,
	conversation: ConversationKey,
	answered: number,
	working: boolean,
) {
	const hold = useHeld(AgentConversation, { session, conversation }, []);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	return useCached(
		cache,
		reader ? JSON.stringify(["reply", session, conversation, answered, working]) : undefined,
		(ctx) => recent((q, c) => reader!.entries(q, c), ctx),
		10000,
	);
}
export function useBranch(cache: PreviewCache, session: SessionId, at: Location | null) {
	const vcs = useHeld(Vcs, at ? { session } : undefined, []);
	const review = vcs.kind === "ready" ? vcs.held.plain : undefined;
	return useCached(
		cache,
		review && at ? JSON.stringify(["git", session, at.machine, at.folder]) : undefined,
		async (ctx) => {
			const found = await review!.stack({ at: at! }, ctx);
			return found.kind === "none" ? "" : found.stack.branch;
		},
		20000,
	);
}
