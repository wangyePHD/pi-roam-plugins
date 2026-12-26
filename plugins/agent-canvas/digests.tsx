// Lightweight per-node transcript digests: every active node's first task and latest visible reply/tool are read once
// when the node appears or its run state changes (busy / settled), two at a time through official
// `AgentConversation.entries` windows. Never on a clock tick, never for archived nodes, and never while the canvas is
// hidden. The inspector reuses the same digest instead of issuing a second read.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ConversationSummary, type NodeDigest, summarizeEntries, summaryEmpty } from "./summary.ts";

const MAX_WORKERS = 2;
const SEP = "\u001f";
const ROW = "\u001e";

export type DigestRequest = {
	readonly id: string;
	readonly conversation: ConversationKey;
	readonly version: "busy" | "settled";
};

/** Encode one node's digest request: node id, conversation key and its run phase. */
export function digestSpec(id: string, conversation: ConversationKey, busy: boolean): string {
	return `${id}${SEP}${conversation}${SEP}${busy ? "busy" : "settled"}`;
}

function parseSpecs(specs: string): readonly DigestRequest[] {
	if (specs === "") return [];
	const requests: DigestRequest[] = [];
	for (const part of specs.split(ROW)) {
		const [id, conversation, version] = part.split(SEP);
		if (id === undefined || conversation === undefined) continue;
		requests.push({
			id,
			conversation: conversation as ConversationKey,
			version: version === "busy" ? "busy" : "settled",
		});
	}
	return requests;
}

function DigestWorker({
	session,
	request,
	onDone,
}: {
	readonly session: SessionId;
	readonly request: DigestRequest;
	readonly onDone: (request: DigestRequest, summary: ConversationSummary | undefined) => void;
}) {
	const hold = useHeld(AgentConversation, { session, conversation: request.conversation }, []);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const runRef = useRef(action.run);
	runRef.current = action.run;
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const finished = useRef(false);
	useEffect(() => {
		if (hold.kind === "loading") return;
		if (reader === undefined) {
			if (finished.current) return;
			finished.current = true;
			onDone(request, undefined);
			return;
		}
		let current = true;
		void runRef
			.current(async (ctx) => {
				const [first, recent] = await Promise.all([
					reader.entries({ order: "ascending", limit: 6 }, ctx),
					reader.entries({ order: "descending", limit: 20 }, ctx),
				]);
				return summarizeEntries(
					first.items as EntryRecord[],
					recent.items as EntryRecord[],
					request.version === "busy",
				);
			})
			.then((answer) => {
				if (!current || finished.current) return;
				finished.current = true;
				const summary =
					answer.kind === "done" && answer.value !== undefined && !summaryEmpty(answer.value)
						? answer.value
						: undefined;
				onDone(request, summary);
			})
			.catch(() => {
				if (!current || finished.current) return;
				finished.current = true;
				onDone(request, undefined);
			});
		return () => {
			current = false;
		};
	}, [hold.kind, onDone, reader, request]);
	return null;
}

/** The headless workers for queued digest requests. */
export function DigestWorkers({
	session,
	requests,
	onDone,
}: {
	readonly session: SessionId;
	readonly requests: readonly DigestRequest[];
	readonly onDone: (request: DigestRequest, summary: ConversationSummary | undefined) => void;
}) {
	return (
		<>
			{requests.map((request) => (
				<DigestWorker
					key={`${request.id}:${request.version}`}
					onDone={onDone}
					request={request}
					session={session}
				/>
			))}
		</>
	);
}

/**
 * Queue bounded digest reads for the active node specs. Completed summaries stay per canvas mount and are reused by
 * the nodes and the inspector; a request repeats only when a node appears or its busy/settled phase changes.
 */
export function useNodeDigests(
	specs: string,
	shown: boolean,
): {
	readonly digests: ReadonlyMap<string, NodeDigest>;
	readonly workers: readonly DigestRequest[];
	readonly onDone: (request: DigestRequest, summary: ConversationSummary | undefined) => void;
} {
	const requests = useMemo(() => parseSpecs(specs), [specs]);
	const [digests, setDigests] = useState<ReadonlyMap<string, NodeDigest>>(() => new Map());
	const [pending, setPending] = useState<readonly DigestRequest[]>([]);
	const fetched = useRef(new Map<string, string>());
	const queued = useRef(new Map<string, string>());
	const active = useRef(new Map<string, string>());
	active.current = new Map(requests.map((request) => [request.id, request.version]));

	const onDone = useCallback((request: DigestRequest, summary: ConversationSummary | undefined) => {
		if (queued.current.get(request.id) === request.version) queued.current.delete(request.id);
		setPending((old) => old.filter((item) => !(item.id === request.id && item.version === request.version)));
		if (active.current.get(request.id) !== request.version) return;
		fetched.current.set(request.id, request.version);
		setDigests((old) => {
			const next = new Map(old);
			next.set(request.id, {
				version: request.version,
				status: summary === undefined ? "hidden" : "ready",
				...(summary === undefined ? {} : { summary }),
			});
			return next;
		});
	}, []);

	useEffect(() => {
		if (!shown) {
			queued.current.clear();
			setPending([]);
			return;
		}
		const wanted = new Map(requests.map((request) => [request.id, request.version]));
		for (const [id, version] of [...queued.current]) {
			if (wanted.get(id) !== version) queued.current.delete(id);
		}
		const additions: DigestRequest[] = [];
		for (const request of requests) {
			if (fetched.current.get(request.id) === request.version) continue;
			if (queued.current.get(request.id) === request.version) continue;
			queued.current.set(request.id, request.version);
			additions.push(request);
		}
		setPending((old) => {
			const kept = old.filter(
				(item) => wanted.get(item.id) === item.version && fetched.current.get(item.id) !== item.version,
			);
			if (additions.length === 0 && kept.length === old.length) return old;
			return [...kept, ...additions];
		});
		setDigests((old) => {
			let changed = false;
			const next = new Map(old);
			for (const request of requests) {
				const current = next.get(request.id);
				if (current?.version === request.version) continue;
				next.set(request.id, { version: request.version, status: "loading" });
				changed = true;
			}
			for (const id of next.keys()) {
				if (wanted.has(id)) continue;
				next.delete(id);
				changed = true;
			}
			return changed ? next : old;
		});
	}, [requests, shown]);

	return {
		digests,
		workers: shown ? pending.slice(0, MAX_WORKERS) : [],
		onDone,
	};
}
