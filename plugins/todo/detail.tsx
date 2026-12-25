import { Button, Input, TextArea } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ContextMenu,
	createPortal,
	type EntryRecord,
	ErrorLine,
	FolderIcon,
	navigate,
	OpenInNewIcon,
	SheetFrame,
	type TargetNamesAnswer,
	useAction,
	useComponent,
	useHeld,
	useLinks,
	useMessages,
	useSelection,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ComponentType,
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import styles from "./detail.module.css";
import { detailMessages } from "./detail-messages.ts";
import { useImeGuard } from "./ime.ts";
import { type Item, p, projects, Todos } from "./plugin.ts";

type Props = { item: Item };
type Glyph = ComponentType<{ name: string; value: string; small?: boolean }>;
const Sources = createContext<{ names: TargetNamesAnswer; looks: Map<WorkspaceId, string> } | undefined>(undefined);
// One live, permission-filtered set of names for the rail. Never mount a conversation to preview a task.
export function DetailProvider({ items, children }: { items: readonly Item[]; children: ReactNode }) {
	const workspaces = useMemo(
		() => [
			...new Set(
				items.flatMap(({ session, project }) => [...(project ? [project] : []), ...(session ? [session] : [])]),
			),
		],
		[items],
	);
	const names = useTargetNames({ workspaces });
	const feed = useSelection(projects, { workspace: PI_WORKSPACE, screen: p.id("todo-projects") });
	const rows = feed.kind === "ready" ? feed.rows : undefined;
	const next = feed.kind === "ready" && feed.moreAfter ? feed.more : undefined;
	const { overlap } = useAction();
	const last = useRef<string>(undefined);
	const cursor = `${rows?.length}:${rows?.at(-1)?.row}`;
	useEffect(() => {
		if (!next) {
			last.current = undefined;
			return;
		}
		if (last.current === cursor) return;
		last.current = cursor;
		void overlap(next);
	}, [next, cursor, overlap]);
	const looks = useMemo(() => {
		const map = new Map<WorkspaceId, string>();
		for (const row of rows ?? []) {
			const look = row.marks["tswy.sidebar.project-appearance"];
			if (typeof look === "string") map.set(row.row, look);
		}
		return map;
	}, [rows]);
	return <Sources.Provider value={{ names, looks }}>{children}</Sources.Provider>;
}
function useSource(item: Item) {
	const catalog = useContext(Sources);
	const get = (id?: WorkspaceId) => (id ? catalog?.names.workspaces.get(id) : undefined);
	const session = get(item.session),
		project = get(item.project);
	return {
		session: session?.present ? session : undefined,
		project: project?.present ? project : undefined,
		look: item.project ? catalog?.looks.get(item.project) : undefined,
	};
}
// Entry links use the host's own routing. Without an entry provider the live session still opens normally.
function Jump({
	item,
	variant,
	close,
}: {
	item: Item;
	variant: "menu" | "icon" | "button";
	close?: (() => void) | undefined;
}) {
	const { t } = useMessages(detailMessages);
	const { session } = useSource(item);
	const links = useLinks();
	const Entry = useComponent(TranscriptEntryLink);
	if (!item.session) return null;
	function draw(href?: string) {
		const go = () => {
			if (!session) return;
			close?.();
			if (href) navigate(href);
			else links.open({ kind: "workspace", workspace: session.workspace });
		};
		const label = t(session ? "open" : "unavailable");
		if (variant === "menu")
			return (
				<ContextMenu.Item disabled={!session} icon={<OpenInNewIcon />} onClick={go}>
					{label}
				</ContextMenu.Item>
			);
		if (variant === "button")
			return session ? (
				<Button hierarchy="tertiary" onClick={go}>
					{label}
				</Button>
			) : null;
		return session ? (
			<button
				type="button"
				className={styles.jump}
				data-todo-open=""
				aria-label={label}
				title={`${label} · ${session.name}`}
				onClick={go}
			>
				<OpenInNewIcon />
			</button>
		) : null;
	}
	if (Entry && session && item.conversation && item.entry)
		return (
			<Entry session={item.session} conversation={item.conversation} entry={item.entry as EntryRecord["id"]}>
				{draw}
			</Entry>
		);
	return draw();
}
export function OpenSource({ item }: Props) {
	return <Jump item={item} variant="menu" />;
}
export function Origin({ item, ProjectGlyph }: Props & { ProjectGlyph?: Glyph | undefined }) {
	const { t } = useMessages(detailMessages);
	const { project, session, look } = useSource(item);
	if (!item.project && !item.session) return null;
	return (
		<div className={styles.origin} data-todo-origin="">
			{project && (ProjectGlyph ? <ProjectGlyph name={project.name} value={look ?? ""} small /> : <FolderIcon />)}
			<span className={styles.name}>{project?.name || session?.name || t("unavailable")}</span>
			<Jump item={item} variant="icon" />
		</div>
	);
}
function Metadata({ item }: Props) {
	const { t, locale } = useMessages(detailMessages);
	const { project, session } = useSource(item);
	return (
		<dl className={styles.meta}>
			{item.project && (
				<>
					<dt>{t("project")}</dt>
					<dd>{project?.name || t("unavailable")}</dd>
				</>
			)}
			{item.session && (
				<>
					<dt>{t("session")}</dt>
					<dd>{session?.name || t("unavailable")}</dd>
				</>
			)}
			<dt>{t("created")}</dt>
			<dd>{new Date(item.created).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</dd>
		</dl>
	);
}
function validLink(link: string) {
	return /^https?:\/\//i.test(link) && link.length <= 2048 && URL.canParse(link);
}
function Info({ item, close, edit }: Props & { close: () => void; edit: () => void }) {
	const { t } = useMessages(detailMessages);
	return (
		<div data-todo-details="" className={styles.info}>
			<strong>{item.title}</strong>
			<Metadata item={item} />
			{item.description && <section>{item.description}</section>}
			{item.context && (
				<section>
					<h4>{t("context")}</h4>
					{item.context}
				</section>
			)}
			{item.excerpt && (
				<section>
					<h4>{t("excerpt")}</h4>
					{item.excerpt}
				</section>
			)}
			{!!item.links?.length && (
				<section>
					<h4>{t("links")}</h4>
					{[...new Set(item.links)].filter(validLink).map((link) => (
						<a key={link} href={link} target="_blank" rel="noopener noreferrer">
							{link}
						</a>
					))}
				</section>
			)}
			<div className={styles.actions}>
				<Jump item={item} variant="button" close={close} />
				<Button data-todo-edit="" hierarchy="secondary" onClick={edit}>
					{t("edit")}
				</Button>
			</div>
		</div>
	);
}
function Editor({ item, close, inline = false }: Props & { close: () => void; inline?: boolean }) {
	const { t } = useMessages(detailMessages);
	// Pin the version that supplied the fields, not the version at save time.
	const [base] = useState(item);
	const [title, setTitle] = useState(base.title),
		[description, setDescription] = useState(base.description ?? ""),
		[context, setContext] = useState(base.context ?? ""),
		[refs, setRefs] = useState(base.links?.join("\n") ?? "");
	const links = refs
		.split("\n")
		.map((s) => s.trim())
		.filter(Boolean);
	const invalid = links.length > 20 || links.some((link) => !validLink(link));
	const ime = useImeGuard();
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		if (inline) {
			input.current?.focus({ preventScroll: true });
			input.current?.select();
		}
	}, [inline]);
	const hold = useHeld(Todos, {}, []);
	const writer = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(writer);
	const conflict = base.version !== item.version;
	const disabled = !writer || conflict || !title.trim() || invalid || action.pending;
	async function save() {
		if (disabled || !writer) return;
		if (inline && title.trim() === base.title) {
			close();
			return;
		}
		const patch = inline ? { title: title.trim() } : { title: title.trim(), context, description, links };
		const result = await action.run((ctx) => writer.plain.edit({ id: base.id, version: base.version, patch }, ctx));
		if (result.kind === "done") close();
	}
	const error = conflict
		? t("changed")
		: invalid
			? t("invalid")
			: action.error || hold.kind === "failed" || hold.kind === "unavailable"
				? t("failure")
				: undefined;
	const field = (
		<Input
			ref={input}
			id={`${id}-title`}
			{...ime.handlers}
			className={styles.input}
			maxLength={200}
			value={title}
			readOnly={action.pending}
			aria-label={t(inline ? "rename" : "title")}
			onValueChange={setTitle}
			onKeyDown={(event) => {
				if (ime.composing(event)) {
					event.stopPropagation();
					return;
				}
				if (event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					if (!action.pending) close();
				}
				if (event.key === "Enter") {
					event.preventDefault();
					event.stopPropagation();
					void save();
				}
			}}
			onBlur={() => {
				if (inline && !action.pending && !error) close();
			}}
		/>
	);
	if (inline)
		return (
			<div data-todo-rename="">
				{field}
				<ErrorLine text={error} />
			</div>
		);
	return (
		<div className={styles.editor} data-todo-editor="">
			<label htmlFor={`${id}-title`}>
				{t("title")}
				{field}
			</label>
			<Metadata item={item} />
			<label htmlFor={`${id}-description`}>
				{t("description")}
				<TextArea
					id={`${id}-description`}
					rows={3}
					maxLength={8000}
					value={description}
					onValueChange={setDescription}
				/>
			</label>
			<label htmlFor={`${id}-context`}>
				{t("context")}
				<TextArea id={`${id}-context`} rows={3} maxLength={4000} value={context} onValueChange={setContext} />
			</label>
			<label htmlFor={`${id}-links`}>
				{t("links")}
				<TextArea id={`${id}-links`} rows={2} placeholder={t("hint")} value={refs} onValueChange={setRefs} />
			</label>
			{item.excerpt && (
				<details>
					<summary>{t("excerpt")}</summary>
					{item.excerpt}
				</details>
			)}
			<ErrorLine text={error} />
			<div className={styles.actions}>
				<Button hierarchy="tertiary" onClick={close}>
					{t("cancel")}
				</Button>
				<Button onClick={() => void save()} disabled={disabled}>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}
function Detail({ item, readOnly, close }: Props & { readOnly: boolean; close: () => void }) {
	const { t } = useMessages(detailMessages);
	const { sheet, open } = useDialog(close);
	const [view, setView] = useState(readOnly);
	if (!open) return null;
	return (
		<SheetFrame title={t("details")} onClose={sheet.close}>
			{view ? (
				<Info item={item} close={sheet.close} edit={() => setView(false)} />
			) : (
				<Editor item={item} close={sheet.close} />
			)}
		</SheetFrame>
	);
}

function Preview({
	item,
	anchor,
	keep,
	leave,
	hide,
	edit,
}: Props & { anchor: HTMLElement; keep: () => void; leave: () => void; hide: () => void; edit: () => void }) {
	const card = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const el = card.current;
		if (!el) return;
		const place = () => {
			const box = anchor.closest("[data-todo-id]")?.getBoundingClientRect() ?? anchor.getBoundingClientRect();
			const width = el.offsetWidth;
			el.style.left = `${Math.max(10, Math.min(window.innerWidth - width - 10, box.right + 10))}px`;
			el.style.top = `${Math.max(10, Math.min(window.innerHeight - el.offsetHeight - 10, box.top - 15))}px`;
		};
		place();
		const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
		resize?.observe(el);
		const dismiss = (event: Event) => {
			if (!(event.target instanceof Node && el.contains(event.target))) hide();
		};
		const key = (event: KeyboardEvent) => {
			if (event.key === "Escape") hide();
		};
		document.addEventListener("scroll", dismiss, true);
		document.addEventListener("pointerdown", dismiss, true);
		document.addEventListener("keydown", key);
		window.addEventListener("resize", place);
		return () => {
			resize?.disconnect();
			document.removeEventListener("scroll", dismiss, true);
			document.removeEventListener("pointerdown", dismiss, true);
			document.removeEventListener("keydown", key);
			window.removeEventListener("resize", place);
		};
	}, [anchor, hide]);
	return createPortal(
		<div ref={card} data-todo-preview="" className={styles.preview} onPointerEnter={keep} onPointerLeave={leave}>
			<Info item={item} close={hide} edit={edit} />
		</div>,
		document.body,
	);
}
export function TaskLabel({
	item,
	edit,
	readOnly = false,
	rename,
	onEdit,
	onRename,
}: Props & {
	edit: boolean;
	readOnly?: boolean;
	rename: boolean;
	onEdit: (open: boolean, readOnly?: boolean) => void;
	onRename: (open: boolean) => void;
}) {
	const title = useRef<HTMLButtonElement>(null);
	const [preview, setPreview] = useState(false);
	const hover = useRef<number>(undefined),
		click = useRef<number>(undefined);
	const keep = () => window.clearTimeout(hover.current);
	const hide = () => {
		keep();
		setPreview(false);
	};
	const leave = () => {
		keep();
		hover.current = window.setTimeout(() => setPreview(false), 180);
	};
	const cancelClick = () => window.clearTimeout(click.current);
	useEffect(
		() => () => {
			window.clearTimeout(hover.current);
			window.clearTimeout(click.current);
		},
		[],
	);
	if (rename) return <Editor item={item} inline close={() => onRename(false)} />;
	return (
		<>
			<button
				ref={title}
				type="button"
				data-todo-label=""
				className={styles.title}
				onPointerEnter={(event) => {
					if (event.pointerType === "touch" || event.buttons) return;
					keep();
					hover.current = window.setTimeout(() => {
						if (
							title.current?.isConnected &&
							!document.querySelector('[role="menu"],[role="dialog"],[data-todo-dragging]')
						)
							setPreview(true);
					}, 400);
				}}
				onPointerLeave={leave}
				onPointerDown={hide}
				onContextMenu={() => {
					hide();
					cancelClick();
				}}
				onClick={(event) => {
					cancelClick();
					hide();
					if (event.detail === 0) onEdit(true, true);
					else if (event.detail === 1) click.current = window.setTimeout(() => onEdit(true, true), 290);
				}}
				onDoubleClick={() => {
					cancelClick();
					hide();
					onRename(true);
				}}
			>
				{item.title}
			</button>
			{preview && !edit && title.current && (
				<Preview
					item={item}
					anchor={title.current}
					keep={keep}
					leave={leave}
					hide={hide}
					edit={() => {
						hide();
						onEdit(true);
					}}
				/>
			)}
			{edit && <Detail item={item} readOnly={readOnly} close={() => onEdit(false)} />}
		</>
	);
}
