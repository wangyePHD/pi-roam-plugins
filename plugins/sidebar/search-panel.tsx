// The global search panel: a field over every openable place (sessions, places, things, files; the mention types' own
// sources) and the messages of every session the person may read. Picking a place opens it; picking a message opens
// its transcript at that entry. Nothing here is a command: commands keep their own ⌘K menu.
//
// The results mount only once something is typed, so no source searches on an empty query.

import { Button } from "@earendil-works/elanor-react";
import { Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { SearchHit } from "@earendil-works/pi-roam/v1/search";
import {
	ChatBubbleIcon,
	CloseIcon,
	createPortal,
	navigate,
	SearchIcon,
	useComponent,
	useLinks,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type MutableRefObject,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { type GoToItem, useGoTo } from "./go-to.tsx";
import { useImeGuard } from "./ime.ts";
import { useMessageSearch } from "./message-search.ts";
import { messages } from "./messages.ts";
import styles from "./search-panel.module.css";

/** What the field's keys reach of the results: how many rows there are, and how to open one. */
type Handle = {
	readonly count: number;
	readonly runAt: (index: number) => void;
};

type GoToRow = {
	readonly kind: "goto";
	readonly key: string;
	readonly group: string;
	readonly item: GoToItem;
	readonly stale: boolean;
	readonly run: () => void;
};

type HitRow = {
	readonly kind: "hit";
	readonly key: string;
	readonly run: () => void;
};

type Row = GoToRow | HitRow;

export function SearchPanel({ workspace, onClose }: { readonly workspace: WorkspaceId; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const [query, setQuery] = useState("");
	const trimmed = query.trim();
	const [active, setActive] = useState(0);
	const handle = useRef<Handle | null>(null);
	const ime = useImeGuard();

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (ime.composing(event)) return;
		const count = handle.current?.count ?? 0;
		if (event.key === "ArrowDown") {
			event.preventDefault();
			if (count > 0) setActive((at) => Math.min(at + 1, count - 1));
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			if (count > 0) setActive((at) => Math.max(at - 1, 0));
		} else if (event.key === "Enter") {
			event.preventDefault();
			handle.current?.runAt(active);
		}
	};

	const panel = (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on the backdrop closes the panel.
		<div
			className={styles.backdrop}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			role="presentation"
		>
			<div aria-label={t("searchLabel")} aria-modal="true" className={styles.panel} role="dialog">
				<div className={styles.field}>
					<span className={styles.fieldIcon}>
						<SearchIcon />
					</span>
					<input
						// biome-ignore lint/a11y/noAutofocus: the panel exists to be typed in.
						autoFocus
						aria-label={t("searchLabel")}
						className={styles.input}
						data-sidebar-search-input=""
						{...ime.handlers}
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
						}}
						onKeyDown={onKeyDown}
						placeholder={t("searchPlaceholder")}
						spellCheck={false}
						type="text"
						value={query}
					/>
					<button aria-label={t("close")} className={styles.close} onClick={onClose} type="button">
						<CloseIcon />
					</button>
				</div>
				{trimmed === "" ? (
					<div className={styles.results}>
						<p className={styles.status}>{t("searchHint")}</p>
					</div>
				) : (
					<SearchResults
						active={active}
						handle={handle}
						onClose={onClose}
						query={trimmed}
						setActive={setActive}
						workspace={workspace}
					/>
				)}
			</div>
		</div>
	);
	return createPortal(panel, document.body);
}

/** The results of one non-empty query: openable places by group, then the matching messages. */
function SearchResults({
	workspace,
	query,
	active,
	setActive,
	handle,
	onClose,
}: {
	readonly workspace: WorkspaceId;
	readonly query: string;
	readonly active: number;
	readonly setActive: (next: number) => void;
	readonly handle: MutableRefObject<Handle | null>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const goTo = useGoTo(query, workspace);
	const { matches, retry } = useMessageSearch(query);
	const links = useLinks();
	const EntryLink = useComponent(TranscriptEntryLink);
	const hrefs = useRef(new Map<string, string>());

	const groups = useMemo(() => goTo.shown?.groups ?? [], [goTo.shown]);
	const rows: Row[] = [];
	for (const group of groups) {
		for (const [at, item] of group.items.entries()) {
			const stale = goTo.shown?.asked.query !== query || at >= group.found;
			rows.push({
				kind: "goto",
				key: item.key,
				group: group.key,
				item,
				stale,
				run: () => {
					if (stale) return;
					links.open(item.target, item.to);
					onClose();
				},
			});
		}
	}
	if (EntryLink !== undefined && matches.kind === "ready") {
		for (const hit of matches.hits) {
			const key = hitKey(hit);
			rows.push({
				kind: "hit",
				key,
				run: () => {
					const href = hrefs.current.get(key);
					if (href !== undefined) {
						navigate(href);
						onClose();
					}
				},
			});
		}
	}
	const indexOf = new Map(rows.map((row, at) => [row.key, at]));
	const current = rows.length === 0 ? -1 : Math.min(active, rows.length - 1);
	const messagesDone = EntryLink === undefined || matches.kind === "ready" || matches.kind === "failed";
	const pending = !goTo.done || !messagesDone;

	useEffect(() => {
		handle.current = {
			count: rows.length,
			runAt: (index) => {
				const row = rows[index];
				row?.run();
			},
		};
	});
	useEffect(
		() => () => {
			handle.current = null;
		},
		[handle],
	);

	const rowClass = (index: number) => (index === current ? `${styles.row} ${styles.active}` : styles.row);
	const failedMessages = EntryLink !== undefined && matches.kind === "failed";

	return (
		<div className={styles.results}>
			{goTo.sources}
			{rows.length === 0 && !failedMessages ? (
				<p className={styles.status}>{pending ? t("searching") : t("nothingFound")}</p>
			) : (
				<>
					{groups.map((group) => {
						const groupRows = rows.filter(
							(row): row is GoToRow => row.kind === "goto" && row.group === group.key,
						);
						if (groupRows.length === 0) return null;
						return (
							<section aria-label={text(group.title)} className={styles.group} key={group.key}>
								<h3 className={styles.groupTitle}>{text(group.title)}</h3>
								{groupRows.map((row) => {
									const index = indexOf.get(row.key) ?? 0;
									const Icon = row.item.icon;
									return (
										<button
											className={rowClass(index)}
											disabled={row.stale}
											key={row.key}
											onClick={row.run}
											onMouseEnter={() => setActive(index)}
											type="button"
										>
											<span className={styles.icon}>
												<Icon />
											</span>
											<span className={styles.text}>
												<span className={styles.label}>{row.item.label}</span>
												{row.item.hint === undefined ? null : (
													<span className={styles.hint}>{row.item.hint}</span>
												)}
											</span>
										</button>
									);
								})}
							</section>
						);
					})}
					{renderMessages()}
				</>
			)}
			{failedMessages ? (
				<div className={styles.error}>
					<span>{t("searchFailed")}</span>
					<Button density="compact" hierarchy="secondary" onClick={retry}>
						{t("retry")}
					</Button>
				</div>
			) : null}
			{(goTo.shown?.errors ?? []).map((group) => (
				<div className={styles.error} key={group.key}>
					{text(group.title)}: {group.error}
				</div>
			))}
		</div>
	);

	function renderMessages(): ReactNode {
		if (EntryLink === undefined) return null;
		const hitRows = rows.filter((row): row is HitRow => row.kind === "hit");
		const searching = matches.kind === "loading" || matches.kind === "idle";
		if (hitRows.length === 0 && !searching && matches.kind !== "failed") return null;
		const hits = matches.kind === "ready" ? matches.hits : [];
		return (
			<section aria-label={t("messages")} className={styles.group}>
				<h3 className={styles.groupTitle}>{t("messages")}</h3>
				{searching ? <p className={styles.status}>{t("searching")}</p> : null}
				{hitRows.map((row) => {
					const index = indexOf.get(row.key) ?? 0;
					const hit = hits.find((each) => hitKey(each) === row.key);
					if (hit === undefined) return null;
					const title = hit.place.title || t("untitledSession");
					const path = hit.place.path
						.filter((place) => place.kind !== Pi.name && place.name)
						.map((place) => place.name)
						.join(" / ");
					return (
						<EntryLink conversation={hit.conversation} entry={hit.entry} key={row.key} session={hit.session}>
							{(href) => {
								hrefs.current.set(row.key, href);
								return (
									<button
										className={rowClass(index)}
										onClick={row.run}
										onMouseEnter={() => setActive(index)}
										type="button"
									>
										<span className={styles.icon}>
											<ChatBubbleIcon />
										</span>
										<span className={styles.text}>
											<span className={styles.label}>
												{title}
												{path === "" ? null : <span className={styles.path}> · {path}</span>}
											</span>
											<span className={styles.snippet}>{hit.snippet}</span>
										</span>
									</button>
								);
							}}
						</EntryLink>
					);
				})}
			</section>
		);
	}
}

function hitKey(hit: SearchHit): string {
	return `message:${hit.session}/${hit.conversation}/${hit.entry}`;
}
