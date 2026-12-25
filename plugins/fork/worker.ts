import { allow, type Context, constant, defineFacet, deny, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationId,
	type Cursor,
	type EntryRecord,
	InboxDoc,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { cut, importPrefix } from "./history.ts";
import { problem, Transfer } from "./plugin.ts";
export default defineFacet((host) => {
	host.serve(
		Transfer,
		(_params, _principal, _admitted, self) => {
			const state = self.registry(SessionSettings),
				harness = self.registry(SessionHarness);
			async function open(ctx: Context, source: boolean) {
				const worker = await until(harness, (h) => h !== undefined, ctx);
				if (!worker || worker.closing) throw problem("denied");
				if (source) await worker.ready(ctx);
				const settings = await until(state, (s) => s !== undefined, ctx);
				if (!settings?.known || settings.ended) throw problem("denied");
				const main = await worker.durable.conversation(conversationId(settings.main), ctx);
				if (!main) throw problem("denied");
				return main;
			}
			async function idle(tx: Tx, id: ConversationId) {
				const activity = await tx.doc(LiveDoc, id),
					queue = await tx.doc(InboxDoc, id);
				if (activity.run || activity.compactions?.length || queue.items.length) throw problem("busy");
				const s = state.value;
				if (!s?.known || s.ended || harness.value?.closing || conversationId(s.main) !== id)
					throw problem("changed");
				return s;
			}
			return {
				async read({ key, conversation }, ctx) {
					const main = await open(ctx, true);
					const { tail, ...config } = await main.commit(async (tx) => {
						const s = await idle(tx, main.id);
						if (key !== "tail" && s.main !== conversation) throw problem("changed");
						const options = s.conversations.get(s.main);
						return {
							tail: await tx.latestEntryId(main.id),
							model: options?.model ?? s.model,
							location: options?.location === undefined ? s.location : options.location,
							...(options?.compaction !== undefined ? { compaction: options.compaction } : {}),
						};
					}, ctx);
					const rows: EntryRecord[] = [];
					let cursor: Cursor | undefined,
						bytes = 0;
					if (tail)
						do {
							const batch = await main.entries({ order: "ascending", maxEntryId: tail }, 100, cursor, ctx);
							for (const entry of batch.items) {
								bytes += Buffer.byteLength(JSON.stringify(entry));
								if (bytes > 64 * 1024 * 1024) throw problem("large");
								rows.push(entry);
							}
							cursor = batch.next;
						} while (cursor);
					const entries = cut(rows, key);
					if (!entries) throw problem("changed");
					return { ...config, entries: [...entries], last: entries.at(-1)?.id ?? 0 };
				},
				async write({ entries }, ctx) {
					const main = await open(ctx, false);
					return main.commit(async (tx) => {
						const s = await idle(tx, main.id);
						if (s.main !== ROOT_MAIN || (await tx.latestEntryId(main.id))) throw problem("changed");
						await importPrefix(
							entries as EntryRecord[],
							async (draft) => (await tx.appendEntry(main.id, draft)).id,
						);
						return null;
					}, ctx);
				},
			};
		},
		{ admit: (_, p) => constant(p.kind === "server" ? allow({}) : deny("Server only")) },
	);
});
