// Message search over the session transcripts: the person's session search, held only while the query is nonblank.
// Adapted from Pi Roam's search plugin (plugins/search/message-search.ts), which keeps its hook private to the command
// menu's results page.

import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type SearchHit, SessionSearch } from "@earendil-works/pi-roam/v1/search";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

const PARAMS = {};
const NO_READ = [] as const;
const LIMIT = 30;
const DEBOUNCE_MS = 200;

export type MessageMatches =
	| { readonly kind: "idle" | "loading" | "failed" }
	| { readonly kind: "ready"; readonly hits: readonly SearchHit[] };

/** Search a nonblank query. Clearing the query clears any published matches. */
export function useMessageSearch(query: string): { readonly matches: MessageMatches; readonly retry: () => void } {
	const [attempt, setAttempt] = useState(0);
	const [releaseHold, setReleaseHold] = useState(false);
	const hold = useHeld(SessionSearch, query === "" || releaseHold ? undefined : PARAMS, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const search = held?.plain.search;
	const request = useMemo(
		() => (query === "" || search === undefined ? undefined : { query, search, attempt }),
		[query, search, attempt],
	);
	const { overlap } = useAction(held);
	const run = useEffectEvent(overlap);
	const [result, setResult] = useState<{
		readonly request: NonNullable<typeof request>;
		readonly matches: MessageMatches;
	}>();
	useEffect(() => {
		if (!releaseHold) return;
		setReleaseHold(false);
	}, [releaseHold]);
	useEffect(() => {
		if (request === undefined) return;
		const abort = new AbortController();
		const timer = setTimeout(() => {
			void run((ctx) =>
				request.search({ query: request.query, limit: LIMIT }, withAbortSignal(abort.signal, ctx)),
			).then((answer) => {
				if (abort.signal.aborted) return;
				setResult({
					request,
					matches: answer.kind === "done" ? { kind: "ready", hits: answer.value } : { kind: "failed" },
				});
			});
		}, DEBOUNCE_MS);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	}, [request]);
	const retry = () => {
		if (held === undefined) setReleaseHold(true);
		setAttempt((n) => n + 1);
	};
	if (query === "") return { matches: { kind: "idle" }, retry };
	if (releaseHold || hold.kind === "loading") return { matches: { kind: "loading" }, retry };
	if (hold.kind !== "ready") return { matches: { kind: "failed" }, retry };
	return {
		matches: result !== undefined && result.request === request ? result.matches : { kind: "loading" },
		retry,
	};
}
