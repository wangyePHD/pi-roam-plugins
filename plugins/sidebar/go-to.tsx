// The search of openable places: the source of every mention type with both a `source` and an `open`, rendered for a
// query with `purpose: "open"` at the rail's workspace, its items listed by group as rows that open what they name.
// Adapted from the commands plugin's own "Go to" (plugins/commands/go-to.tsx in Pi Roam): same public registries
// (`MentionTypes`, `useReportedList`), no commands.

import type { JsonValue, MessageData, TableItem, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { type Destination, type Target, useRegistry } from "@earendil-works/pi-roam/v1/web";
import {
	type Found,
	groupOrder,
	groupRank,
	type ListGroup,
	type ListReport,
	type MentionTypeEntry,
	MentionTypes,
	type ShownList,
	useReportedList,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { type ComponentType, memo, type ReactNode, useCallback, useMemo } from "react";

/** A row of the search: what it names, shown as the source said, and where a pick goes. */
export type GoToItem = {
	readonly key: string;
	readonly label: string;
	readonly hint: string | undefined;
	readonly icon: ComponentType;
	readonly score: number;
	readonly target: Target;
	readonly to: Destination | undefined;
};

/** Openable places for a query at a workspace: its sources to render (they draw nothing), the list as last answered. */
export type GoTo = {
	readonly sources: ReactNode;
	readonly shown: ShownList<{ readonly query: string }, GoToItem, MessageData> | undefined;
	readonly done: boolean;
};

/** Place search for `query` (not empty) at `workspace`. */
export function useGoTo(query: string, workspace: WorkspaceId): GoTo {
	const types = useRegistry(MentionTypes);
	const where = useMemo<MentionWhere>(() => ({ workspace }), [workspace]);
	const groups = useMemo(() => groupsOf(types), [types]);
	const asked = useMemo(() => ({ query }), [query]);
	const list = useReportedList<Source, { readonly query: string }, GoToItem, MessageData>(asked, groups, LIMITS);
	const sources = list.sources.map((source) => (
		<TypeSource
			Source={source.component}
			entry={source.entry}
			key={source.key}
			query={query}
			report={list.reporterOf(source)}
			where={where}
		/>
	));
	return { sources, shown: list.shown, done: list.done };
}

/** Without separate sections, keep the full set of top matches a source can offer. */
const LIMITS = { group: 20, step: 20 } as const;

/** A mention type the search renders the source of: its key, the source's component, the type. */
type Source = {
	readonly key: string;
	readonly component: NonNullable<MentionTypeEntry["page"]["source"]>;
	readonly entry: MentionTypeEntry;
};

/** The types with a source and an `open`, in their groups, in the fixed order. */
function groupsOf(
	types: ReadonlyMap<string, TableItem<MentionTypeEntry>> | undefined,
): readonly ListGroup<Source, MessageData>[] {
	const groups = new Map<
		string,
		{ key: string; title: MessageData; rank: number; plugin: string; sources: Source[] }
	>();
	for (const { value: entry, plugin } of types?.values() ?? []) {
		const component = entry.page.source;
		if (component === undefined || entry.page.open === undefined) continue;
		const key = entry.group === "own" ? entry.type.name : entry.group;
		const group = groups.get(key) ?? {
			key,
			title: entry.page.title,
			rank: groupRank(entry.group),
			plugin,
			sources: [],
		};
		group.sources.push({ key: entry.type.name, component, entry });
		groups.set(key, group);
	}
	return [...groups.values()].sort(groupOrder);
}

/** One type's source, rendered for the query; its items made rows where its `open` answers a target. */
const TypeSource = memo(function TypeSource(props: {
	readonly Source: Source["component"];
	readonly entry: MentionTypeEntry;
	readonly query: string;
	readonly where: MentionWhere;
	readonly report: (found: ListReport<GoToItem>) => void;
}) {
	const { Source, entry, query, where, report } = props;
	const open = entry.page.open;
	const mapped = useCallback(
		(found: Found<JsonValue>) => {
			const items: GoToItem[] = [];
			for (const item of found.items) {
				const at = open?.(item.subject, item.label, where);
				if (at?.kind !== "target") continue;
				items.push({
					key: `${entry.type.name}:${item.key}`,
					label: item.label,
					hint: item.hint,
					icon: item.icon ?? entry.page.icon,
					score: item.score,
					target: at.target,
					to: at.to,
				});
			}
			report({ query: found.query, items, done: found.done, error: found.error });
		},
		[entry, open, where, report],
	);
	return <Source base purpose="open" query={query} report={mapped} scope={where} where={where} />;
});
