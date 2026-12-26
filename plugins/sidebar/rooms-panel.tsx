// Same native rail links, selection and context menus as Projects; same card grid as Sessions.
import { SideNavigation } from "@earendil-works/elanor-react";
import { bool, type EpochMs, type IdOf, mayMake, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CheckIcon,
	CloseIcon,
	ErrorLine,
	FolderIcon,
	plugin,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	usePageSlot,
	useSelection,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { RoomKind, VisibleRooms } from "../agent-room/contract.ts";
import b from "./bulk.module.css";
import { bulkMessages } from "./bulk-messages.ts";
import { messages } from "./messages.ts";
import { ModelLogo } from "./model-logo.tsx";
import { useRoomBulk } from "./room-bulk.tsx";
import s from "./rooms-panel.module.css";
import { SectionAction, SectionHead } from "./section-head.tsx";
import cards from "./sessions-list.module.css";

type Row = Extract<RailRow, { kind: "thing" }>;
// Avoid subscribing to member output or transcripts when browsing rooms.
const fields = ["status", "cwd", "createdAt"] as const;
const Created = createContext(0);
const roomFolds = plugin("tswy.sidebar").pageSlot<boolean>("room-folds", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
function RoomTime() {
	const at = useContext(Created);
	const { locale } = useMessages(messages);
	return at > 0 ? (
		<span title={new Date(at).toLocaleString(locale)}>
			<TimeAgo at={at as EpochMs} className={s.time} />
		</span>
	) : null;
}
function RoomCard({ row, bulk }: { row: Row; bulk: ReturnType<typeof useRoomBulk> }) {
	if (row.workspace === (bulk.model.rootPath[0] ?? bulk.model.root)) return <Card row={row} bulk={bulk} />;
	return <NestedCard row={row} bulk={bulk} />;
}
// Selection rows don't confer menu permissions. Resolve from the actual place.
function NestedCard({ row, bulk }: { row: Row; bulk: ReturnType<typeof useRoomBulk> }) {
	const { model } = bulk;
	const listing = model.things(
		row.workspace,
		row.path,
		model.source.useThings(row.workspace),
		model.source.useGrouping(),
	);
	if (listing.kind !== "ready") return null;
	const found = [...listing.content, ...listing.here.flatMap((g) => g.rows)].find(
		(r) => r.thing === row.thing && r.letIn && !r.hidden && !r.from,
	);
	return found ? <Card row={found} bulk={bulk} /> : null;
}
function Card({ row, bulk }: { row: Row; bulk: ReturnType<typeof useRoomBulk> }) {
	const { t } = useMessages(messages);
	const { model, status: states } = bulk;
	const checked = bulk.ids?.has(row.thing);
	const local = row.workspace !== (model.rootPath[0] ?? model.root);
	const facts = model.source.useFacts(local && checked ? row.workspace : undefined);
	const { places } = bulk;
	useEffect(() => {
		if (!local || !checked) return;
		places.set(row.thing, { facts, row });
		return () => {
			places.delete(row.thing);
		};
	}, [places, facts, row, checked, local]);
	const hold = useThing(RoomKind, row.workspace, row.thing as IdOf<typeof RoomKind>, fields);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const running = data?.status === "running";
	const folder = data?.cwd.trim();
	useEffect(() => {
		if (data?.status) states.set(row.thing, data.status);
		return () => {
			states.delete(row.thing);
		};
	}, [states, row.thing, data?.status]);

	const status = t(
		running
			? "roomRunning"
			: data?.status === "done"
				? "roomDone"
				: data
					? "roomIdle"
					: hold.kind === "loading"
						? "loading"
						: "unavailable",
	);
	return (
		<SideNavigation.Item>
			<div
				className={`${cards.thread} ${s.card}`}
				data-sidebar-room={row.thing}
				data-bulk-active={bulk.active || undefined}
				data-bulk-selected={checked || undefined}
				onClickCapture={(event) => bulk.click(event, row.thing)}
			>
				{bulk.active && (
					<input
						className={b.box}
						type="checkbox"
						aria-label={row.name}
						checked={!!checked}
						readOnly
						disabled={bulk.busy}
					/>
				)}
				{running && (
					<svg aria-hidden="true" className={cards.runningBorder} data-sidebar-running="" focusable="false">
						<rect pathLength="100" strokeDasharray="30 70" opacity="0.32" />
						<rect pathLength="100" strokeDasharray="16 84" strokeDashoffset="-14" />
					</svg>
				)}
				<a
					data-logo-button=""
					tabIndex={-1}
					aria-label={row.name}
					className={`${cards.avatar} ${s.avatar}`}
					href={model.linkOf(row)}
				>
					<ModelLogo id={row.thing} title={row.name} />
				</a>
				<Created.Provider value={data?.createdAt ?? 0}>
					<RailRowView model={model} row={row} />
				</Created.Provider>
				<a
					href={model.linkOf(row)}
					tabIndex={-1}
					className={`${cards.details} ${s.meta}`}
					aria-label={`${row.name}，${status}`}
				>
					<span data-room-state={data?.status || "unavailable"} className={s.state}>
						{status}
					</span>
					{folder && (
						<span className={cards.project} title={folder}>
							<FolderIcon />
							<span>{folder.split("/").filter(Boolean).at(-1) || "/"}</span>
						</span>
					)}
				</a>
			</div>
		</SideNavigation.Item>
	);
}
export function RoomsPanel({ model }: { model: RailModel }) {
	const { t, locale } = useMessages(messages);
	const { t: bulkText } = useMessages(bulkMessages);
	const hold = useWorkspace(PI_WORKSPACE, ["info", "makes"]);
	const root = model.rootPath[0] ?? model.root;
	const path = useMemo(() => [root], [root]);
	const all = model.things(root, path, model.source.useThings(root), model.source.useGrouping());
	const nested = useSelection(VisibleRooms, { workspace: root });
	const roomModel = useMemo<RailModel>(
		() => ({ ...model, look: (row) => ({ ...model.look(row), lead: "none", line: RoomTime }) }),
		[model],
	);
	const links = useLinks();
	const make = useMakeIn();
	const action = useAction();
	const [name, setName] = useState("");
	const [editing, setEditing] = useState(false);
	const mounted = useRef(false);
	const add = useRef<HTMLButtonElement>(null);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	useEffect(() => {
		if (editing) input.current?.focus();
	}, [editing]);
	// Room ids are time-ordered; show newly created rooms first without waiting on each room's metadata.
	const list =
		all.kind === "ready"
			? [...all.content, ...all.here.flatMap((group) => group.rows)]
					.filter((row) => row.thingKind === RoomKind.name && !row.hidden && row.letIn)
					.sort((a, b) => b.thing.localeCompare(a.thing))
			: [];
	// A session agent creates in its own workspace. Discover rooms with a single
	// permission-filtered selection; never scan every session or read its chat.
	const known = new Set(list.map((r) => r.thing));
	if (nested.kind === "ready")
		for (const item of nested.rows) {
			if (known.has(item.row) || item.parent === root) continue;
			list.push({
				kind: "thing",
				thing: item.row,
				thingKind: RoomKind.name,
				workspace: item.parent,
				name: item.name,
				path: [root, item.parent],
				from: null,
				letIn: true,
				shares: false,
				places: false,
				fixed: false,
				kept: false,
				hidden: false,
			});
		}
	list.sort((a, b) => b.thing.localeCompare(a.thing));
	const bulk = useRoomBulk(roomModel, list, editing);
	const rows = bulk.rows;
	const [pinsClosed, foldPins] = usePageSlot(roomFolds, `${root}:pinned`);
	const [roomsClosed, foldRooms] = usePageSlot(roomFolds, `${root}:recent`);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { info, makes } = hold.held.data;
	function cancel() {
		setName("");
		setEditing(false);
		add.current?.focus();
	}
	async function create() {
		if (action.pending) return;
		const result = await action.run((ctx) =>
			make(
				info.workspace,
				RoomKind,
				{
					name: name.trim() || `${t("rooms")} ${new Date().toLocaleString(locale).replaceAll("/", "-")}`,
					input: {},
				},
				ctx,
			),
		);
		if (!mounted.current || result.kind !== "done") return;
		cancel();
		links.open({ kind: "thing", workspace: info.workspace, thing: result.value.thing });
	}
	// Pinning is personal. Preserve the same stable newest-first order within each group as Shift selection.
	const pinned = bulk.showing ? [] : rows.filter((r) => bulk.pinned.includes(r.thing));
	const rest = pinned.length ? rows.slice(pinned.length) : rows;
	const controls = !bulk.showing && !bulk.active && mayMake(makes, RoomKind) && (
		<button
			type="button"
			ref={add}
			className={s.icon}
			title={t("newRoom")}
			aria-label={t("newRoom")}
			aria-expanded={editing}
			disabled={action.pending}
			onClick={() => (editing ? cancel() : setEditing(true))}
		>
			<AddIcon />
		</button>
	);
	function group(kind: "pinned" | "rooms" | "archived", items: Row[], first: boolean) {
		const pins = kind === "pinned";
		const label = t(pins ? "pinned" : bulk.showing ? "archived" : pinned.length ? "otherRooms" : "allRooms");
		// Selection always exposes every row covered by select-all, including rooms in a folded group.
		const foldable = !bulk.active && !bulk.showing && items.length > 0;
		const open = !foldable || !(pins ? pinsClosed : roomsClosed);
		return (
			<section className={cards.group} data-room-group={kind} key={kind}>
				<SectionHead
					kind={kind}
					label={label}
					count={all.kind === "ready" ? items.length : undefined}
					open={open}
					toggle={foldable ? () => (pins ? foldPins(!pinsClosed) : foldRooms(!roomsClosed)) : undefined}
				>
					{first && controls}
				</SectionHead>
				{open && all.kind === "ready" && items.length > 0 && (
					<SideNavigation.Root aria-label={label}>
						<SideNavigation.List>
							{items.map((row) => (
								<RoomCard row={row} key={row.thing} bulk={bulk} />
							))}
						</SideNavigation.List>
					</SideNavigation.Root>
				)}
			</section>
		);
	}
	return (
		<div className={cards.panel} data-sidebar-rooms="">
			{!bulk.active && !editing && rows.length > 0 && (
				<SectionAction
					icon="select"
					label={t("selectShort")}
					title={bulkText("selectRooms")}
					onClick={bulk.enter}
				/>
			)}
			<div className={cards.threads} data-sidebar-scroll="">
				{bulk.showing && bulk.archiveLink}
				{editing && (
					<>
						<form
							className={s.create}
							onSubmit={(e) => {
								e.preventDefault();
								void create();
							}}
						>
							<input
								ref={input}
								aria-label={t("roomName")}
								placeholder={t("roomName")}
								value={name}
								disabled={action.pending}
								onChange={(e) => setName(e.target.value)}
								onKeyDown={(e) => {
									if (e.nativeEvent.isComposing) return;
									if (e.key === "Escape") {
										e.preventDefault();
										cancel();
									}
								}}
							/>
							<button
								type="submit"
								className={s.icon}
								aria-label={t("confirmRoom")}
								title={t("confirmRoom")}
								disabled={action.pending}
							>
								<CheckIcon />
							</button>
							<button
								type="button"
								className={s.icon}
								aria-label={t("cancel")}
								title={t("cancel")}
								onClick={cancel}
								disabled={action.pending}
							>
								<CloseIcon />
							</button>
						</form>
						<ErrorLine text={action.error} />
					</>
				)}

				{pinned.length > 0 && group("pinned", pinned, true)}
				{(rest.length > 0 || !pinned.length) && group(bulk.showing ? "archived" : "rooms", rest, !pinned.length)}
				{all.kind === "failed" ? (
					<ErrorLine text={all.error} />
				) : all.kind === "loading" ? (
					<div className={cards.note}>{t("loading")}</div>
				) : (
					!rows.length && <div className={cards.note}>{t("noRooms")}</div>
				)}
				{nested.kind === "ready" && nested.moreAfter && (
					<button
						className={s.archives}
						type="button"
						disabled={action.pending}
						onClick={() => void action.run((ctx) => nested.more(ctx))}
					>
						{t("more")}
					</button>
				)}
				{!bulk.showing && bulk.archiveLink}
			</div>
			{bulk.bar}
		</div>
	);
}
