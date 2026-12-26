import { Children, MainClock, SessionLogo, TreeToggle, useAgentTree } from "./agents.tsx";
import { BulkBar, BulkEntry, BulkGroup, BulkProvider, useBulkRow } from "./bulk.tsx";
// The Sessions view below the two buttons: T3 Thread's triage, under this plugin's own names. Sessions are grouped
// by what they need from the person, newest activity first: Pinned, Working and Inbox at the top; Snoozed, Settled
// and Archived below. A row draws through the coding app's own `RailRowView` (native look, pin, rename, move, share,
// archive), with the project, "Waiting for you", the snooze time and the quick Snooze / Settle / Wake / Undo
// actions under it.

import { SideNavigation } from "@earendil-works/elanor-react";
import { type ArchivedRow, bool, type Context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckIcon,
	ErrorLine,
	UndoIcon,
	useAction,
	useArchived,
	useMessages,
	usePageSlot,
	useTargetNames,
	useWorkspace,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import {
	createContext,
	type DragEvent,
	type PointerEvent,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ProjectGlyph, useProjectLooks } from "./appearance.tsx";
import { avatarOf } from "./avatars.ts";
import { messages } from "./messages.ts";
import { SectionHead } from "./section-head.tsx";
import styles from "./sessions-list.module.css";
import { Snooze } from "./snooze.tsx";
import { type Change, type Entry, screen, useThreads } from "./threads-data.ts";
import { badge, type Group, indefinite } from "./triage.ts";

import { UnreadCount } from "./unread.tsx";

const page = webPlugin("tswy.sidebar");
const startsClosed = page.pageSlot<boolean>("starts-closed", {
	initial: true,
	stored: { version: 1, schema: bool() },
});
const startsOpen = page.pageSlot<boolean>("starts-open", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

type ThreadData = ReturnType<typeof useThreads>;
type Page = ThreadData["feeds"]["inbox"] | ReturnType<typeof useArchived>;

type Destination = Group | "archived";
type Source =
	| { group: Group; link: RailRow; entry: Entry }
	| { group: "archived"; row: ArchivedRow; restore: (ctx: Context) => Promise<unknown> | undefined };
const Drag = createContext<{
	source: Source | null;
	opened: { group: Destination; id: WorkspaceId } | undefined;
	over: Destination | undefined;
	hover: (group: Destination | undefined) => void;
	start: (source: Source | null) => void;
	accept: (group: Destination) => boolean;
	drop: (group: Destination) => void;
} | null>(null);
function sessionId(source: Source) {
	return source.group === "archived" ? source.row.workspace : source.entry.row.row;
}

// A visual copy only: keep the live row in place for hit testing and pointer capture.
function lift(card: HTMLElement, x: number, y: number) {
	const rect = card.getBoundingClientRect();
	const ghost = card.cloneNode(true) as HTMLElement;
	ghost.removeAttribute("data-sidebar-session");
	ghost.removeAttribute("data-movable");
	ghost.removeAttribute("id");
	for (const el of ghost.querySelectorAll("[id]")) el.removeAttribute("id");
	ghost.inert = true;
	ghost.setAttribute("aria-hidden", "true");
	ghost.classList.add(styles.floating);
	ghost.style.width = `${rect.width}px`;
	ghost.style.height = `${rect.height}px`;
	const dx = rect.left - x,
		dy = rect.top - y;
	const follow = (cx: number, cy: number) => {
		ghost.style.translate = `${cx + dx}px ${cy + dy - 4}px`;
	};
	follow(x, y);
	card.ownerDocument.body.append(ghost);
	return { follow, remove: () => ghost.remove() };
}
// Keep native link drags (including Pi mentions). The card surface uses pointer
// capture so a second drag doesn't depend on the previous DOM node's dragend.
function useCardDrag(source: Source, enabled = true) {
	const drag = useContext(Drag);
	const preview = useRef<ReturnType<typeof lift> | null>(null);
	useEffect(
		() => () => {
			preview.current?.remove();
		},
		[],
	);
	const press = useRef<{ id: number; x: number; y: number; moving: boolean } | null>(null);
	function hit(event: PointerEvent) {
		const section = event.currentTarget.ownerDocument
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>("[data-sidebar-group]");
		if (
			!section ||
			section.closest("[data-sidebar-sessions]") !== event.currentTarget.closest("[data-sidebar-sessions]")
		)
			return;
		return section.dataset.sidebarGroup as Destination;
	}
	function cancel() {
		preview.current?.remove();
		preview.current = null;
		if (press.current?.moving) drag?.start(null);
		press.current = null;
	}
	return {
		"data-movable": enabled || undefined,
		"data-lifted": (drag?.source && sessionId(drag.source) === sessionId(source)) || undefined,
		"data-landed": (drag?.opened?.id === sessionId(source) && drag.opened.group === source.group) || undefined,
		onDragStartCapture: (event: DragEvent) => {
			if (!enabled || event.defaultPrevented) return;
			event.dataTransfer.setData("application/x-tswy-session", "session");
			drag?.start(source);
		},
		onDragStart: (event: DragEvent) => {
			if (!enabled) return;
			event.dataTransfer.effectAllowed = "all";
			const rect = event.currentTarget.getBoundingClientRect();
			event.dataTransfer.setDragImage?.(event.currentTarget, event.clientX - rect.left, event.clientY - rect.top);
		},
		onDragEnd: () => drag?.start(null),
		onPointerDown: (event: PointerEvent<HTMLElement>) => {
			// React bubbles through portals. Capturing a menu press here redirects the
			// browser's pointerup to the card, so the original menu item never gets clicked.
			const target = event.target;
			if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
			if (
				!enabled ||
				event.button !== 0 ||
				event.pointerType !== "mouse" ||
				target.closest(
					'a,button,input,select,textarea,[contenteditable],[role="button"],[role="menuitem"],[role="menu"],[role="dialog"]',
				)
			)
				return;
			event.currentTarget.setPointerCapture(event.pointerId);
			press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
		},
		onPointerMove: (event: PointerEvent<HTMLElement>) => {
			const p = press.current;
			if (!p || p.id !== event.pointerId) return;
			if (!p.moving) {
				if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < 5) return;
				p.moving = true;
				preview.current = lift(event.currentTarget, p.x, p.y);
				drag?.start(source);
			}
			preview.current?.follow(event.clientX, event.clientY);
			drag?.hover(hit(event));
		},
		onPointerUp: (event: PointerEvent) => {
			const p = press.current;
			if (!p || p.id !== event.pointerId) return;
			const target = p.moving && hit(event);
			if (p.moving && target && drag?.accept(target)) drag.drop(target);
			cancel();
		},
		onLostPointerCapture: cancel,
		onPointerCancel: cancel,
	};
}
export function SessionsList({ root, model }: { readonly root: WorkspaceId; readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const { groups, unreadCounts, feeds, errors, change, place } = useThreads(root);
	const [source, setSource] = useState<Source | null>(null);
	const [opened, expand] = useState<{ group: Destination; id: WorkspaceId }>();
	const [over, hover] = useState<Destination>();
	function start(next: Source | null) {
		setSource(next);
		hover(undefined);
	}
	const queue = useRef(Promise.resolve());
	useEffect(() => {
		if (!source) return;
		const end = () => {
			setSource(null);
			hover(undefined);
		};
		document.addEventListener("dragend", end, true);
		document.addEventListener("drop", end);
		return () => {
			document.removeEventListener("dragend", end, true);
			document.removeEventListener("drop", end);
		};
	}, [source]);
	const move = useAction();
	const active = source && source.group !== "archived" ? source : undefined;
	const own = model.source.useFacts(active?.entry.row.row);
	const parent = model.source.useFacts(active?.entry.row.parent);
	const menu =
		active && model.menus.menu(active.link, { own, parent, sessions: { kind: "unavailable", why: undefined } });
	const archiveItem = menu?.kind === "ready" ? menu.end.find((item) => item.id === "pi.coding.archive") : undefined;
	function accept(group: Destination) {
		return !!source && source.group !== group && (group === "archived" ? archiveItem?.kind === "run" : !!place);
	}
	function drop(group: Destination) {
		if (!source || !accept(group)) return;
		expand({ group, id: sessionId(source) });
		queue.current = queue.current.then(async () => {
			await move.overlap(async (ctx) => {
				if (group === "archived") {
					if (archiveItem?.kind === "run") await archiveItem.run(ctx);
					return;
				}
				if (!place) return;
				if (source.group === "archived") {
					await source.restore(ctx);
					await place(source.row.workspace, group, Date.now(), ctx);
				} else await place(source.entry.row.row, group, source.entry.row.touchedAt, ctx);
			});
		});
	}
	const looks = useProjectLooks(root);
	const archive = useArchived(root, { screen });
	const archived = archive.kind === "ready" ? archive.rows.filter((row) => row.kind === SessionWorkspace.name) : [];
	const parents = Object.values(groups).flatMap((entries) => entries.map(({ row }) => row.parent));
	const names = useTargetNames({ workspaces: [...new Set(parents)] }).workspaces;
	if (feeds.inbox.kind === "unavailable") return <p className={styles.note}>{t("unavailable")}</p>;

	// Retain empty drop targets during a drag. Otherwise don't make an empty Working group
	// compete with the inbox, or hide a failure or a page the person can still fetch.
	const show = (group: Group) => {
		const page = feeds[group];
		return (
			!!source ||
			(group !== "pinned" && group !== "working") ||
			!!groups[group].length ||
			!!unreadCounts[group] ||
			page.kind === "failed" ||
			(page.kind === "ready" && page.moreAfter)
		);
	};
	function list(group: Group) {
		if (!show(group)) return null;
		const items = groups[group];
		const page = feeds[group];
		return (
			<Section key={group} unread={unreadCounts[group]} count={items.length} group={group} page={page} root={root}>
				{items.map((entry) => (
					<Thread
						change={change}
						entry={entry}
						key={entry.row.row}
						look={looks.get(entry.row.parent)}
						project={names.get(entry.row.parent)?.name || t("root")}
					/>
				))}
			</Section>
		);
	}

	return (
		<BulkProvider
			archive={archive}
			feeds={feeds}
			key={root}
			groups={groups}
			archived={archived}
			place={place}
			model={model}
		>
			<Drag.Provider value={{ source, start, accept, drop, opened, over, hover }}>
				<BulkEntry />
				<div className={styles.panel} data-sidebar-sessions="">
					<div className={styles.threads} data-sidebar-scroll="">
						<ErrorLine text={move.error} />
						{[...errors].map((error) => error && <ErrorLine key={error} text={error} />)}
						{list("pinned")}
						{list("working")}
						{list("inbox")}
						{feeds.manual.kind === "ready" && feeds.manual.moreAfter && (
							<button
								className={styles.more}
								type="button"
								onClick={() => {
									if (feeds.manual.kind === "ready") void move.run(feeds.manual.more);
								}}
							>
								{t("more")}
							</button>
						)}
						<div className={styles.bottom}>
							{list("snoozed")}
							{list("settled")}
							<Section count={archived.length} group="archived" page={archive} root={root}>
								{archived.map((row) => (
									<Restore key={row.workspace} row={row} />
								))}
							</Section>
						</div>
					</div>
					<BulkBar />
				</div>
			</Drag.Provider>
		</BulkProvider>
	);
}

function Section({
	unread = 0,
	root,
	group,
	count,
	page,
	children,
}: {
	readonly root: WorkspaceId;
	readonly group: Group | "archived";
	readonly unread?: number;
	readonly count: number;
	readonly page: Page;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [collapsed, setCollapsed] = usePageSlot(
		group === "pinned" || group === "working" || group === "inbox" ? startsOpen : startsClosed,
		`${root}:${group}`,
	);
	const action = useAction();
	const more = page.kind === "ready" && page.moreAfter;
	const drag = useContext(Drag);

	const allowed = drag?.accept(group);

	function handle(event: DragEvent) {
		if (!drag?.source) return;
		event.preventDefault();
		event.stopPropagation();
		event.dataTransfer.dropEffect = allowed ? "move" : "none";
		drag.hover(allowed ? group : undefined);
	}
	const opened = drag?.opened;
	const handled = useRef<typeof opened>(undefined);
	useEffect(() => {
		if (opened?.group === group && handled.current !== opened) {
			handled.current = opened;
			setCollapsed(false);
		}
	}, [opened, group, setCollapsed]);
	const open = !collapsed;
	return (
		<fieldset
			aria-label={t(group)}
			className={styles.group}
			data-sidebar-group={group}
			data-over={(allowed && drag?.over === group) || undefined}
			onDragOverCapture={handle}
			onDragLeave={(event) => {
				if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
					drag?.hover(undefined);
			}}
			onDropCapture={(event) => {
				if (!drag?.source) return;
				event.preventDefault();
				event.stopPropagation();
				drag?.hover(undefined);
				if (allowed) {
					drag.drop(group);
				}
				drag.start(null);
			}}
		>
			<SectionHead
				kind={group}
				label={t(group)}
				count={count || page.kind === "ready" ? count : undefined}
				more={more}
				open={open}
				toggle={() => setCollapsed(!collapsed)}
				badge={!open && unread > 0 ? <UnreadCount count={unread} /> : null}
			/>
			<BulkGroup group={group} />
			{open && (
				<>
					{count > 0 && (
						<SideNavigation.Root aria-label={t(group)}>
							<SideNavigation.List>{children}</SideNavigation.List>
						</SideNavigation.Root>
					)}
					{!count && !more && page.kind === "ready" && !drag?.source && (
						<div className={styles.note}>{t("empty")}</div>
					)}
					{more && (
						<button
							className={styles.more}
							disabled={action.pending}
							onClick={() => void action.run(page.more)}
							type="button"
						>
							{t("more")}
						</button>
					)}
					<ErrorLine text={page.kind === "failed" ? page.error : action.error} />
				</>
			)}
		</fieldset>
	);
}

function Thread({
	look,
	entry,
	project,
	change,
}: {
	readonly entry: Entry;
	readonly project: string;
	readonly look: string | undefined;
	readonly change: ThreadData["change"];
}) {
	const { row, facts, group } = entry;
	const bulk = useBulkRow(row.row);
	const tree = useAgentTree(row);
	const { t, locale } = useMessages(messages);
	const action = useAction();
	const link = useMemo<RailRow>(
		() => ({
			kind: "workspace",
			workspace: row.row,
			workspaceKind: row.kind,
			name: row.name,
			access: undefined,
			path: [row.parent, row.row],
			presence: {
				kind: "present",
				touchedAt: row.touchedAt,
				summary: row.summary,
				attention: row.attention,
				marks: row.marks,
			},
		}),
		[row],
	);
	const { icon, label } = badge(project);
	const sleep = group === "snoozed";
	const done = group === "settled";
	function send(command: Change) {
		if (change) void action.run((ctx) => change(entry, command, ctx));
	}
	return (
		<SideNavigation.Item>
			<div
				className={styles.thread}
				data-sidebar-session={row.row}
				data-asking={facts.asking || undefined}
				{...useCardDrag({ group, link, entry }, !bulk.active)}
				{...bulk.props}
			>
				{bulk.checkbox}
				{facts.working && !facts.failed && !facts.asking && (
					<svg aria-hidden="true" className={styles.runningBorder} data-sidebar-running="" focusable="false">
						<rect pathLength="100" strokeDasharray="30 70" opacity="0.32" />
						<rect pathLength="100" strokeDasharray="16 84" strokeDashoffset="-14" />
					</svg>
				)}
				<button
					type="button"
					tabIndex={-1}
					aria-label={row.name}
					data-logo-button=""
					className={styles.avatar}
					onClick={(event) =>
						event.currentTarget.parentElement?.querySelector<HTMLAnchorElement>("a[data-coding-row]")?.click()
					}
				>
					<SessionLogo model={tree.model} id={row.row} title={row.name} />
				</button>
				<RailRowView model={bulk.model} row={link} />
				<div className={styles.details}>
					<span className={styles.project} title={project}>
						{look ? <ProjectGlyph value={look} name={project} small /> : icon || null}
						<span>{label}</span>
					</span>
					{row.marks["tswy.fork.origin"] ? (
						<span
							role="img"
							title={t("conversationFork")}
							aria-label={t("conversationFork")}
							className={styles.fork}
						>
							⑂
						</span>
					) : null}
					<TreeToggle tree={tree} />
					{facts.working && !facts.failed && !facts.asking && <MainClock row={link} />}
					{facts.asking && <strong>{t("asking")}</strong>}
					{sleep && (
						<time>
							{facts.until === indefinite
								? t("forever")
								: new Date(facts.until).toLocaleString(locale, {
										month: "numeric",
										day: "numeric",
										hour: "numeric",
										minute: "2-digit",
									})}
						</time>
					)}
					{change && (!facts.asking || sleep || done) && (
						<div className={styles.actions}>
							{sleep || done ? (
								<button className={styles.quick} onClick={() => send("reset")} type="button">
									<UndoIcon />
									{t(sleep ? "wake" : "undo")}
								</button>
							) : (
								<>
									{!facts.failed && <Snooze choose={send} />}
									{!facts.working && (
										<button className={styles.quick} onClick={() => send("settle")} type="button">
											<CheckIcon />
											{t("settle")}
										</button>
									)}
								</>
							)}
						</div>
					)}
				</div>
			</div>
			<Children tree={tree} waiting={entry.questions} />
			<ErrorLine text={action.error} />
		</SideNavigation.Item>
	);
}

function Restore({ row }: { readonly row: ArchivedRow }) {
	const { t } = useMessages(messages);
	const bulk = useBulkRow(row.workspace);
	const place = useWorkspace(row.parent, []);
	const held = place.kind === "ready" ? place.held : undefined;
	const move = held?.can.move;
	const action = useAction(held);
	const restore = (ctx: Context) => move?.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx);
	return (
		<SideNavigation.Item>
			<div
				className={styles.archive}
				{...useCardDrag({ group: "archived", row, restore }, !!move && !action.pending && !bulk.active)}
				{...bulk.props}
			>
				<span
					aria-hidden="true"
					className={styles.avatar}
					style={{ background: avatarOf(row.workspace, row.name).background }}
				>
					{avatarOf(row.workspace, row.name).label}
				</span>
				{bulk.checkbox}
				<span title={row.name}>{row.name}</span>
				{move && (
					<button
						className={styles.quick}
						disabled={action.pending}
						onClick={() => void action.run(restore)}
						type="button"
					>
						{t("restore")}
					</button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</SideNavigation.Item>
	);
}
