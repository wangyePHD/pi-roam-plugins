import { arr, bool, int, obj, sessionOf, str, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	CheckIcon,
	ChevronRightIcon,
	CloseSmallIcon,
	ContextMenu,
	DeleteIcon,
	DescriptionIcon,
	EditIcon,
	InfoIcon,
	KeyboardArrowDownIcon,
	Menu,
	type PlainAccess,
	plugin,
	UndoIcon,
	useAction,
	useHeld,
	useMessages,
	usePageSlot,
	usePageView,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComponentType, type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { Access } from "./access.tsx";
import { byDay, dayKey, midnight } from "./days.ts";
import { DetailProvider, OpenSource, Origin, TaskLabel } from "./detail.tsx";
import { useImeGuard } from "./ime.ts";
import styles from "./list.module.css";
import { listMessages } from "./list-messages.ts";
import { type Item, Preview, type Source, Todos } from "./plugin.ts";

type API = PlainAccess<typeof Todos>;
type Glyph = ComponentType<{ name: string; value: string; small?: boolean }>;
const web = plugin("tswy.todo");
const grouped = web.pageSlot<boolean>("group-by-day", { initial: true, stored: { version: 1, schema: bool() } });
const folds = web.pageSlot<{ key: string; open: boolean }[]>("day-folds", {
	initial: [],
	stored: { version: 1, schema: arr(obj({ key: str(), open: bool() })) },
});
function useToday() {
	const [today, set] = useState(() => midnight(Date.now()));
	useEffect(() => {
		let timer: number;
		const refresh = () => {
			window.clearTimeout(timer);
			const now = Date.now();
			set(midnight(now));
			timer = window.setTimeout(refresh, Math.max(100, midnight(now, 1) - now + 50));
		};
		refresh();
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, []);
	return today;
}
const folded = web.pageSlot<boolean>("folded", { initial: false, stored: { version: 1, schema: bool() } });
const finished = web.pageSlot<boolean>("finished", { initial: false, stored: { version: 1, schema: bool() } });
const minHeight = 116,
	maxHeight = 1400;
const height = web.pageSlot<number>("height", {
	initial: 260,
	stored: { version: 1, schema: int({ min: minHeight, max: maxHeight }) },
});
function clamp(value: number) {
	return Math.min(maxHeight, Math.max(minHeight, Math.round(value)));
}

function Splitter({ size, change }: { size: number; change: (next: number, save: boolean) => void }) {
	const { t } = useMessages(listMessages);
	const drag = useRef<{ y: number; size: number; pointer: number } | null>(null);
	const next = (y: number) => {
		const start = drag.current;
		return start ? clamp(start.size + start.y - y) : size;
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: a focusable separator supports the window splitter pattern
		<div
			role="separator"
			aria-label={t("resize")}
			aria-orientation="horizontal"
			aria-valuemin={minHeight}
			aria-valuemax={maxHeight}
			aria-valuenow={size}
			tabIndex={0}
			className={styles.splitter}
			data-todo-resize=""
			onPointerDown={(event) => {
				if (event.button !== 0 || !event.isPrimary) return;
				event.preventDefault();
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = {
					pointer: event.pointerId,
					y: event.clientY,
					size: event.currentTarget.parentElement?.offsetHeight || size,
				};
			}}
			onPointerMove={(event) => {
				if (drag.current?.pointer === event.pointerId) change(next(event.clientY), false);
			}}
			onPointerUp={(event) => {
				if (drag.current?.pointer === event.pointerId) {
					change(next(event.clientY), true);
					drag.current = null;
				}
			}}
			onLostPointerCapture={() => {
				if (drag.current) {
					drag.current = null;
					change(size, true);
				}
			}}
			onDoubleClick={() => change(260, true)}
			onKeyDown={(event) => {
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					change(clamp(size + (event.key === "ArrowDown" ? -16 : 16)), true);
				}
			}}
		/>
	);
}

// Freeze the visible path when the person opens the field. Navigating elsewhere while typing
// must never silently attach a draft to a different conversation.
function QuickAdd({ api, close }: { api: API; close: () => void }) {
	const page = usePageView();
	const [place] = useState(() => {
		const path = page.kind === "app" || page.kind === "target" ? page.path : [];
		const project = path.findLast((row) => row.kind === Project.name);
		const session = path.findLast((row) => row.kind === SessionWorkspace.name);
		const source: Source = {
			...(project ? { project: project.workspace } : {}),
			...(session ? { session: sessionOf(session.workspace) } : {}),
		};
		return { source, label: [project?.name, session?.name].filter(Boolean).join(" / ") };
	});
	const props = { api, close, label: place.label };
	return place.source.session ? (
		<SessionAdd {...props} source={{ ...place.source, session: place.source.session }} />
	) : (
		<AddInput {...props} source={place.source} />
	);
}
type AddProps = { api: API; close: () => void; source: Source; label: string };
function SessionAdd(props: AddProps & { source: Required<Pick<Source, "session">> & Source }) {
	const main = useMainConversation(props.source.session);
	return (
		<AddInput
			{...props}
			source={main.kind === "ready" ? { ...props.source, conversation: main.main } : props.source}
		/>
	);
}
function AddInput({ api, close, source, label }: AddProps) {
	const { t } = useMessages(listMessages);
	const [text, setText] = useState("");
	const [personal, setPersonal] = useState(!label);
	const [failed, setFailed] = useState(false);
	const request = useRef<{ key: string; id: string } | undefined>(undefined);
	const action = useAction(api);
	const ime = useImeGuard();
	const field = useRef<HTMLInputElement>(null);
	useEffect(() => field.current?.focus({ preventScroll: true }), []);
	const title = text.trim();
	// Leave the field ready for the next Enter. Dismiss only an empty field, and only on
	// an outside press (not a blur that could move the row a person is trying to click).
	useEffect(() => {
		if (text || action.pending) return;
		const input = field.current;
		if (!input) return;
		const panel = input.closest("[data-todo-list]");
		function outside(e: PointerEvent) {
			if (e.target instanceof Element && !panel?.contains(e.target) && !e.target.closest("[data-todo-link-menu]"))
				close();
		}
		input.ownerDocument.addEventListener("pointerdown", outside, true);
		return () => input.ownerDocument.removeEventListener("pointerdown", outside, true);
	}, [text, action.pending, close]);
	async function save() {
		if (!title || action.pending) return;
		const draft = { title, ...(personal ? {} : source) };
		const key = JSON.stringify(draft);
		if (request.current?.key !== key) request.current = { key, id: uuidv7() };
		const id = request.current.id;
		const result = await action.run((ctx) => api.add({ via: "manual", request: id, items: [draft] }, ctx));
		if (result.kind === "done") {
			setText("");
			request.current = undefined;
		}
		setFailed(result.kind === "failed");
		const input = field.current;
		if (input?.closest("[data-todo-list]")?.contains(input.ownerDocument.activeElement))
			input.focus({ preventScroll: true });
	}
	return (
		<div className={styles.add}>
			<div className={styles.line}>
				<input
					ref={field}
					data-todo-input=""
					aria-label={t("add")}
					value={text}
					maxLength={200}
					readOnly={action.pending}
					placeholder={t("placeholder")}
					{...ime.handlers}
					onChange={(e) => {
						setText(e.target.value);
						setFailed(false);
					}}
					onKeyDown={(e) => {
						e.stopPropagation();
						if (ime.composing(e)) return;
						if (e.key === "Escape" && !action.pending) close();
						if (e.key === "Enter") {
							e.preventDefault();
							if (!e.repeat) void save();
						}
					}}
				/>
				<button type="button" aria-label={t("save")} disabled={!title || action.pending} onClick={save}>
					<CheckIcon />
				</button>
				<button type="button" aria-label={t("cancel")} disabled={action.pending} onClick={close}>
					<CloseSmallIcon />
				</button>
			</div>
			{label && (
				<Menu.Root>
					<Menu.Trigger className={styles.link} disabled={action.pending}>
						<span>{personal ? t("personal") : label}</span>
						<KeyboardArrowDownIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner>
							<Menu.Popup data-todo-link-menu="" className={styles.menu}>
								<Menu.Item onClick={() => setPersonal(false)}>{label}</Menu.Item>
								<Menu.Item onClick={() => setPersonal(true)}>{t("personal")}</Menu.Item>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
			{failed && (
				<div role="alert" className={styles.error}>
					{action.error || t("failed")}
				</div>
			)}
		</div>
	);
}

function Chevron({ open }: { open: boolean }) {
	return open ? <KeyboardArrowDownIcon /> : <ChevronRightIcon />;
}

type ActionKind = "copy" | "remove" | "complete";
type Act = (item: Item, kind: ActionKind) => void;
function Row({
	item,
	act,
	ProjectGlyph,
	group,
	move,
	pending,
}: {
	item: Item;
	act: Act;
	ProjectGlyph?: Glyph;
	group: Item[];
	move: (id: string, before: string) => void;
	pending?: ActionKind;
}) {
	const { t } = useMessages(listMessages);
	const popup = usePopup();
	const [edit, setEdit] = useState(false),
		[readOnly, setReadOnly] = useState(false),
		[rename, setRename] = useState(false);
	function show(open: boolean, view = false) {
		setReadOnly(view);
		setEdit(open);
	}
	const complete = () => act(item, "complete");
	const checked = !!item.done || pending === "complete";
	const label = t(item.done ? "reopen" : "complete");
	return (
		<ContextMenu.Root popup={popup} disabled={rename || edit}>
			<ContextMenu.Trigger
				render={<div />}
				className={styles.row}
				data-todo-id={item.id}
				data-checked={checked || undefined}
				data-finishing={(pending === "complete" && !item.done) || undefined}
				draggable={!edit && !rename && !pending && group.length > 1}
			>
				<button
					type="button"
					data-todo-complete=""
					title={group.length > 1 ? `${label} · ${t("move")}` : label}
					className={styles.check}
					disabled={!!pending}
					aria-label={`${label}: ${item.title}`}
					aria-pressed={checked}
					onClick={complete}
					onKeyDown={(e) => {
						if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
						e.preventDefault();
						e.stopPropagation();
						const index = group.indexOf(item);
						if (e.key === "ArrowUp" && index > 0) move(item.id, group[index - 1]!.id);
						else if (e.key === "ArrowDown" && index < group.length - 1) move(item.id, group[index + 2]?.id ?? "");
					}}
				>
					<span>{checked && <CheckIcon />}</span>
				</button>
				<div className={styles.body}>
					<TaskLabel
						item={item}
						edit={edit}
						onEdit={show}
						readOnly={readOnly}
						rename={rename}
						onRename={setRename}
					/>
					<Origin item={item} ProjectGlyph={ProjectGlyph} />
				</div>
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup data-todo-menu="" finalFocus={false}>
						<ContextMenu.Item icon={<InfoIcon />} onClick={() => show(true, true)}>
							{t("view")}
						</ContextMenu.Item>
						<ContextMenu.Item icon={<EditIcon />} onClick={() => show(true)}>
							{t("edit")}
						</ContextMenu.Item>
						<OpenSource item={item} />
						<ContextMenu.Item icon={<DescriptionIcon />} onClick={() => act(item, "copy")}>
							{t("copy")}
						</ContextMenu.Item>
						<ContextMenu.Item
							disabled={!!pending}
							icon={item.done ? <UndoIcon /> : <CheckIcon />}
							onClick={complete}
						>
							{label}
						</ContextMenu.Item>
						<ContextMenu.Item
							disabled={!!pending}
							icon={<DeleteIcon />}
							className={styles.error}
							onClick={() => act(item, "remove")}
						>
							{t("remove")}
						</ContextMenu.Item>
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

// Native drag never puts task text or ids on the system clipboard. Only accept drops
// initiated here, in this group. Send an anchor id rather than a stale array index.
function Group({
	items,
	act,
	move,
	ProjectGlyph,
	pending,
}: {
	items: Item[];
	act: Act;
	move: (id: string, before: string) => void;
	ProjectGlyph?: Glyph;
	pending: Record<string, ActionKind>;
}) {
	const id = useRef<string>("");
	const [marker, setMarker] = useState<string>();
	function clear() {
		id.current = "";
		setMarker(undefined);
	}
	function locate(e: DragEvent<HTMLFieldSetElement>) {
		if (!id.current || !e.currentTarget.contains(e.target as Node)) return;
		const rows = e.currentTarget.querySelectorAll<HTMLElement>(":scope > * > [data-todo-id]");
		for (const row of rows) {
			const rect = row.getBoundingClientRect();
			if (e.clientY < rect.top + rect.height / 2) return row.dataset.todoId;
		}
		return "";
	}
	return (
		<fieldset
			className={styles.group}
			data-end={marker === "" || undefined}
			onDragStart={(e) => {
				const row = (e.target as Element).closest<HTMLElement>("[data-todo-id]");
				if (!row || row.parentElement?.parentElement !== e.currentTarget) return;
				if (e.target !== row) {
					e.preventDefault();
					return;
				}
				id.current = row.dataset.todoId ?? "";
				e.dataTransfer.effectAllowed = "move";
				e.dataTransfer.setData("application/x-tswy-todo", "move");
			}}
			onDragEnd={clear}
			onDragLeave={(e) => {
				if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setMarker(undefined);
			}}
			onDragOver={(e) => {
				const before = locate(e);
				if (before === undefined) return;
				e.preventDefault();
				e.stopPropagation();
				e.dataTransfer.dropEffect = "move";
				setMarker(before);
			}}
			onDrop={(e) => {
				const before = locate(e);
				if (before === undefined) return;
				e.preventDefault();
				e.stopPropagation();
				const index = items.findIndex((r) => r.id === id.current);
				if (index >= 0 && before !== id.current && (items[index + 1]?.id ?? "") !== before)
					move(id.current, before);
				clear();
			}}
		>
			{items.map((item) => (
				<div key={item.id} className={styles.wrap} data-before={item.id === marker || undefined}>
					<Row
						item={item}
						group={items}
						act={act}
						move={move}
						ProjectGlyph={ProjectGlyph}
						pending={pending[item.id]}
					/>
				</div>
			))}
		</fieldset>
	);
}

function CurrentAccess({ onRemoved }: { onRemoved: (item: Item) => void }) {
	const page = usePageView();
	const row =
		page.kind === "app" || page.kind === "target"
			? page.path.findLast((p) => p.kind === SessionWorkspace.name)
			: undefined;
	return <Access onRemoved={onRemoved} session={row ? sessionOf(row.workspace) : undefined} />;
}

function Notice({ label, onDismiss, onUndo }: { label: string; onDismiss: () => void; onUndo?: () => void }) {
	const { t } = useMessages(listMessages);
	const [held, setHeld] = useState(false);
	useEffect(() => {
		if (held) return;
		const id = setTimeout(onDismiss, onUndo ? 10000 : 4200);
		return () => clearTimeout(id);
	}, [held, onDismiss, onUndo]);
	return (
		<output
			className={styles.notice}
			onPointerEnter={() => setHeld(true)}
			onPointerLeave={() => setHeld(false)}
			onFocus={() => setHeld(true)}
			onBlur={() => setHeld(false)}
		>
			<span>{label}</span>
			{onUndo && (
				<button type="button" data-todo-undo="" onClick={onUndo}>
					{t("undo")}
				</button>
			)}
			<button type="button" aria-label={t("dismiss")} onClick={onDismiss}>
				<CloseSmallIcon />
			</button>
		</output>
	);
}

type Props = { root: WorkspaceId; model: RailModel; ProjectGlyph?: Glyph };
export function TodoList({ ProjectGlyph }: Props) {
	const hold = useHeld(Todos, {}, ["list"]);
	const preview = useHeld(Preview, {}, ["shown"]);
	const demo = preview.kind === "ready" && preview.held.data.shown ? preview.held.plain : undefined;
	const exit = useAction(demo);
	const { t } = useMessages(listMessages);
	if (hold.kind !== "ready")
		return hold.kind === "loading" ? null : <div className={styles.error}>{t("unavailable")}</div>;
	if (demo)
		return <List key="demo" exitDemo={() => exit.run((c) => demo.close({}, c))} items={[]} api={hold.held.plain} />;
	return <List items={hold.held.data.list} api={hold.held.plain} ProjectGlyph={ProjectGlyph} />;
}

function List({
	items,
	api,
	ProjectGlyph,
	exitDemo,
}: {
	items: Item[];
	api: API;
	ProjectGlyph?: Glyph;
	exitDemo?: () => void;
}) {
	const { t } = useMessages(listMessages);
	const popup = usePopup();
	const [mode, setByDate] = usePageSlot(grouped);
	const [storedFolds, saveFolds] = usePageSlot(folds);
	const today = useToday();
	const [sampleFolds, setSampleFolds] = useState<typeof storedFolds>([]);
	const [preferences, setPreferences] = exitDemo
		? ([sampleFolds, setSampleFolds] as const)
		: ([storedFolds, saveFolds] as const);
	const byDate = exitDemo || mode;
	if (exitDemo)
		items = (["demo0", "demo1", "demo2", "demo3"] as const).map((key, i) => ({
			id: key,
			title: t(key),
			created: midnight(today, i < 2 ? -1 : -10),
			done: 0,
			updated: today,
			version: 1,
			via: "manual",
		}));
	const [collapsed, setClosed] = usePageSlot(folded);
	const closed = !exitDemo && collapsed;
	const [showDone, setShowDone] = usePageSlot(finished);
	const [saved, setHeight] = usePageSlot(height);
	const [sizing, setSizing] = useState<number>();
	const [adding, setAdding] = useState(false);
	const [notice, setNotice] = useState<string>();
	const [deleted, setDeleted] = useState<Item[]>([]);
	const [busy, setBusy] = useState<Record<string, ActionKind>>({});
	const { overlap } = useAction(api);
	const undoAction = useAction(api);
	const active = useMemo(() => items.filter((item) => !item.done), [items]),
		done = useMemo(() => items.filter((item) => item.done), [items]);
	const resizable = !closed && (active.length > 0 || (!!done.length && showDone));
	const size = sizing ?? saved;
	function change(next: number, save: boolean) {
		setSizing(save ? undefined : next);
		if (save) setHeight(next);
	}
	async function move(id: string, before: string) {
		const result = await overlap((ctx) => api.move({ id, before }, ctx));
		if (result.kind === "failed") setNotice(result.error || t("failed"));
	}
	async function act(item: Item, kind: ActionKind) {
		if (kind === "copy") {
			try {
				await navigator.clipboard.writeText(
					[item.title, item.description, item.context, item.excerpt, ...(item.links ?? [])]
						.filter(Boolean)
						.join("\n\n"),
				);
				setNotice(t("copied"));
			} catch {
				setNotice(t("copyFailed"));
			}
			return;
		}
		const { id, version } = item;
		if (busy[id]) return;
		setBusy((old) => ({ ...old, [id]: kind }));
		const result = await overlap(async (ctx) => {
			if (kind === "remove") return api.remove({ id, version }, ctx);
			if (!item.done && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
				await new Promise((resolve) => setTimeout(resolve, 160));
			return api.complete({ id, version, done: !item.done }, ctx);
		});
		setBusy((old) => {
			const next = { ...old };
			delete next[id];
			return next;
		});
		if (result.kind === "failed") setNotice(result.error || t("failed"));
		else if (kind === "remove") setDeleted((old) => [...old, result.value]);
	}
	const last = deleted.at(-1);
	async function undo() {
		if (!last) return;
		const { id, version } = last;
		const result = await undoAction.run((ctx) => api.undo({ id, version }, ctx));
		if (result.kind === "done") setDeleted((items) => items.filter((item) => item !== last));
		else if (result.kind === "failed") setNotice(result.error || t("failed"));
	}
	const shared = { act, move, pending: busy, ProjectGlyph };

	const choices = new Map(preferences.map(({ key, open }) => [key, open]));
	function renderRows(completed: boolean) {
		if (!byDate) return <Group {...shared} items={completed ? done : active} />;
		const yesterday = midnight(today, -1);
		return byDay(completed ? done : active).map(([date, rows]) => {
			const key = (completed ? "done:" : "open:") + dayKey(date);
			const open = choices.get(key) ?? (date === today || date === yesterday);
			const d = new Date(date);
			const label =
				date === today
					? t("today")
					: date === yesterday
						? t("yesterday")
						: d.toLocaleDateString(t("locale"), {
								month: "short",
								day: "numeric",
								weekday: "short",
								...(d.getFullYear() !== new Date(today).getFullYear() && { year: "numeric" }),
							});
			return (
				<div key={key} className={styles.day}>
					<button
						type="button"
						data-todo-day={key}
						className={styles.fold}
						aria-expanded={open}
						title={d.toLocaleDateString(t("locale"), { dateStyle: "full" })}
						onClick={() => setPreferences([...preferences.filter((e) => e.key !== key), { key, open: !open }])}
					>
						<Chevron open={open} />
						<span>{label}</span>
						<small>{rows.length}</small>
					</button>
					{open &&
						(exitDemo ? (
							rows.map((item) => (
								<div key={item.id} className={styles.row}>
									<span className={styles.check}>
										<span />
									</span>
									<span className={styles.body}>{item.title}</span>
								</div>
							))
						) : (
							<Group {...shared} items={rows} />
						))}
				</div>
			);
		});
	}

	return (
		<section
			className={styles.panel}
			aria-label={t("title")}
			data-todo-list=""
			/* The panel hugs its content; the saved height only caps it, so a short list leaves no empty well. */
			style={exitDemo ? { height: 300 } : resizable ? { maxHeight: size } : undefined}
		>
			{resizable && !exitDemo ? <Splitter size={size} change={change} /> : <div className={styles.divider} />}
			<div className={styles.head}>
				{exitDemo ? (
					<>
						<strong style={{ flex: 1, paddingInlineStart: "var(--start)" }}>{t("title")}</strong>
						<button
							type="button"
							data-todo-exit-demo=""
							className={styles.link}
							style={{ flex: "none" }}
							onClick={exitDemo}
						>
							{t("exitDemo")}
						</button>
					</>
				) : (
					<>
						<ContextMenu.Root popup={popup}>
							<ContextMenu.Trigger
								render={<button type="button" />}
								className={styles.fold}
								data-todo-fold=""
								aria-expanded={!closed}
								onClick={() => setClosed(!closed)}
							>
								<Chevron open={!closed} />
								<span>{t("title")}</span>
								<small>{active.length}</small>
							</ContextMenu.Trigger>
							<ContextMenu.Portal>
								<ContextMenu.Positioner>
									<ContextMenu.Popup finalFocus={false}>
										{[true, false].map((mode) => (
											<ContextMenu.Item
												key={String(mode)}
												icon={byDate === mode ? <CheckIcon /> : null}
												onClick={() => setByDate(mode)}
											>
												{t(mode ? "grouped" : "flat")}
											</ContextMenu.Item>
										))}
									</ContextMenu.Popup>
								</ContextMenu.Positioner>
							</ContextMenu.Portal>
						</ContextMenu.Root>
						<CurrentAccess onRemoved={(item) => setDeleted((old) => [...old, item])} />
						<button
							className={styles.plus}
							type="button"
							data-todo-add=""
							aria-label={t("add")}
							title={t("add")}
							onClick={(event) => {
								const parent = event.currentTarget.closest("[data-todo-list]");
								setClosed(false);
								setAdding(true);
								if (adding)
									requestAnimationFrame(() =>
										parent
											?.querySelector<HTMLInputElement>("[data-todo-input]")
											?.focus({ preventScroll: true }),
									);
							}}
						>
							<AddIcon />
						</button>
					</>
				)}
			</div>
			{adding && (
				<div hidden={closed}>
					<QuickAdd api={api} close={() => setAdding(false)} />
				</div>
			)}
			{notice && <Notice label={notice} onDismiss={() => setNotice(undefined)} />}
			{last && (
				<Notice
					key={last.id}
					label={`${t("deleted")} · ${last.title}`}
					onDismiss={() => setDeleted((items) => items.filter((i) => i !== last))}
					onUndo={undo}
				/>
			)}
			{!closed && items.length > 0 && (
				<div className={styles.scroll} data-todo-scroll="">
					<DetailProvider items={showDone ? items : active}>
						{renderRows(false)}
						{done.length > 0 && (
							<button
								type="button"
								data-todo-done=""
								className={styles.fold}
								aria-expanded={showDone}
								onClick={() => setShowDone(!showDone)}
							>
								<Chevron open={showDone} />
								<span>{t("completed")}</span>
								<small>{done.length}</small>
							</button>
						)}
						{showDone && renderRows(true)}
					</DetailProvider>
				</div>
			)}
		</section>
	);
}
