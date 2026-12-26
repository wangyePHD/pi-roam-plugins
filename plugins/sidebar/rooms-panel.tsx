// Same native rail links, selection and context menus as Projects; same card grid as Sessions.
import { SideNavigation } from "@earendil-works/elanor-react";
import { type EpochMs, type IdOf, mayMake, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CheckIcon,
	CloseIcon,
	ErrorLine,
	FolderIcon,
	useAction,
	useLinks,
	useMakeIn,
	useSelection,
	useThing,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { RoomKind, VisibleRooms } from "../agent-room/contract.ts";
import b from "./bulk.module.css";
import { ModelLogo } from "./model-logo.tsx";
import { useRoomBulk } from "./room-bulk.tsx";
import s from "./rooms-panel.module.css";
import cards from "./sessions-list.module.css";

type Row = Extract<RailRow, { kind: "thing" }>;
// Avoid subscribing to member output or transcripts when browsing rooms.
const fields = ["status", "cwd", "createdAt"] as const;
const Created = createContext(0);
function RoomTime() {
	const at = useContext(Created);
	return at > 0 ? (
		<span title={`创建于 ${new Date(at).toLocaleString("zh-CN")}`}>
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

	const status = running
		? "运行中"
		: data?.status === "done"
			? "已结束"
			: data
				? "待开始"
				: hold.kind === "loading"
					? "加载中…"
					: "不可用";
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
						aria-label={`选择 ${row.name}`}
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
					<span className={cards.project} title={folder || status}>
						{folder ? (
							<>
								<FolderIcon />
								<span>{folder.split("/").filter(Boolean).at(-1) || "/"}</span>
							</>
						) : (
							<span>{status}</span>
						)}
					</span>
					{bulk.pinned.includes(row.thing) && !bulk.showing && <span>置顶</span>}
					{running && <span className={cards.dot} />}
					{folder && data?.status !== "done" && <span>{status}</span>}
				</a>
			</div>
		</SideNavigation.Item>
	);
}
export function RoomsPanel({ model }: { model: RailModel }) {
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
				{ name: name.trim() || `协作 ${new Date().toLocaleString("zh-CN").replaceAll("/", "-")}`, input: {} },
				ctx,
			),
		);
		if (!mounted.current || result.kind !== "done") return;
		cancel();
		links.open({ kind: "thing", workspace: info.workspace, thing: result.value.thing });
	}
	return (
		<div className={cards.threads} data-sidebar-rooms="">
			<section className={cards.group}>
				<div className={s.head}>
					<h3>{bulk.showing ? "已归档" : "全部协作室"}</h3>
					{all.kind === "ready" && <span>{rows.length}</span>}
					{!bulk.active && !editing && rows.length > 0 && (
						<button
							className={s.multi}
							type="button"
							aria-label="多选协作室"
							title="多选协作室（⌘ / Ctrl 点击，Shift 连选）"
							onClick={bulk.enter}
						>
							多选
						</button>
					)}
					{!bulk.showing && !bulk.active && mayMake(makes, RoomKind) && (
						<button
							type="button"
							ref={add}
							className={s.icon}
							title="新建协作室"
							aria-label="新建协作室"
							aria-expanded={editing}
							disabled={action.pending}
							onClick={() => (editing ? cancel() : setEditing(true))}
						>
							<AddIcon />
						</button>
					)}
				</div>
				{bulk.bar}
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
								aria-label="新协作室名称"
								placeholder="协作室名称（可选）"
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
								aria-label="确认新建"
								title="确认新建"
								disabled={action.pending}
							>
								<CheckIcon />
							</button>
							<button
								type="button"
								className={s.icon}
								aria-label="取消新建"
								title="取消"
								onClick={cancel}
								disabled={action.pending}
							>
								<CloseIcon />
							</button>
						</form>
						<ErrorLine text={action.error} />
					</>
				)}
				{all.kind === "failed" ? (
					<ErrorLine text={all.error} />
				) : all.kind === "loading" ? (
					<div className={cards.note}>加载中…</div>
				) : rows.length === 0 ? (
					<div className={cards.note}>还没有协作室</div>
				) : (
					<SideNavigation.Root aria-label="协作室列表">
						<SideNavigation.List>
							{rows.map((row) => (
								<RoomCard row={row} key={row.thing} bulk={bulk} />
							))}
						</SideNavigation.List>
					</SideNavigation.Root>
				)}
				{nested.kind === "ready" && nested.moreAfter && (
					<button
						className={s.archives}
						type="button"
						disabled={action.pending}
						onClick={() => void action.run((ctx) => nested.more(ctx))}
					>
						加载更多协作室
					</button>
				)}
				{bulk.archiveLink}
			</section>
		</div>
	);
}
