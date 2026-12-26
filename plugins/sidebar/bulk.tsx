import { type ArchivedRow, MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { CheckIcon, useAction, type useArchived, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import {
	createContext,
	type MouseEvent,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import styles from "./bulk.module.css";
import { bulkMessages } from "./bulk-messages.ts";
import { messages } from "./messages.ts";
import { SectionAction } from "./section-head.tsx";
import type { Entry, useThreads } from "./threads-data.ts";
import type { Group } from "./triage.ts";
export { bulkMessages };

const order: Group[] = ["pinned", "inbox", "working", "snoozed", "settled"];
type Section = Group | "archived";
type Item = { id: WorkspaceId; parent: WorkspaceId; name: string; entry?: Entry };
type Input = Pick<ReturnType<typeof useThreads>, "groups" | "place" | "feeds"> & {
	model: RailModel;
	archived: readonly ArchivedRow[];
	archive: ReturnType<typeof useArchived>;
};
type Command = "archive" | "restore" | "read" | Group;
type Job = { command: Command; items: Item[]; index: number; errors: Map<WorkspaceId, string> };
const Bulk = createContext<ReturnType<typeof useSelectionState> | null>(null);
function useSelectionState({ model, groups, archived, place, archive, feeds }: Input) {
	const [selection, select] = useState<Set<WorkspaceId>>();
	const anchor = useRef<WorkspaceId>(undefined);
	const [job, setJob] = useState<Job>();
	const [errors, fail] = useState<string[]>([]);
	const [confirm, ask] = useState<Command>();
	const [loading, load] = useState<Section>();
	const busy = !!job || !!loading;
	const active = !!selection;
	const byGroup = new Map<Section, Item[]>();
	for (const group of order)
		byGroup.set(
			group,
			groups[group].map((entry) => ({ entry, id: entry.row.row, parent: entry.row.parent, name: entry.row.name })),
		);
	byGroup.set(
		"archived",
		archived.map(({ workspace: id, parent, name }) => ({ id, parent, name })),
	);
	const rows = new Map(
		Array.from(byGroup.values())
			.flat()
			.map((item) => [item.id, item]),
	);
	const selected = Array.from(rows.values()).filter(({ id }) => selection?.has(id));
	function exit() {
		if (job) return;
		load(undefined);
		select(undefined);
		anchor.current = undefined;
		ask(undefined);
		fail([]);
	}
	useEffect(() => {
		if (!active || job) return;
		function onEscape(event: KeyboardEvent) {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopPropagation();
			load(undefined);
			select(undefined);
			anchor.current = undefined;
			ask(undefined);
			fail([]);
		}
		document.addEventListener("keydown", onEscape, true);
		return () => document.removeEventListener("keydown", onEscape, true);
	}, [active, job]);
	const decorated = useMemo<RailModel>(
		() => ({
			...model,
			menus: {
				...model.menus,
				menu(row, levels) {
					const menu = model.menus.menu(row, levels);
					if (menu.kind !== "ready" || row.kind !== "workspace" || active) return menu;
					return {
						...menu,
						items: [
							...menu.items,
							{
								kind: "run",
								title: bulkMessages.message("select"),
								icon: CheckIcon,
								id: "tswy.sidebar.bulk",
								danger: false,
								async run() {
									anchor.current = row.workspace;
									select(new Set([row.workspace]));
								},
							},
						],
					};
				},
			},
		}),
		[model, active],
	);
	function toggle(ids: WorkspaceId[], range = false) {
		if (busy) return;
		const next = new Set(selected.map((r) => r.id));
		const clear = !range && ids.every((id) => next.has(id));
		for (const id of ids)
			if (clear) next.delete(id);
			else next.add(id);
		if (!range) anchor.current = ids[0];
		select(next);
		ask(undefined);
		fail([]);
	}
	// Drain the relevant native pages only when explicitly requested. Selecting a group
	// must not silently stop at the first page. No action starts until the snapshot is complete.
	const { run, pending } = useAction();
	const pages =
		loading === undefined
			? []
			: loading === "archived"
				? [archive]
				: loading === "inbox" || loading === "working"
					? [feeds[loading], feeds.manual, feeds.interrupted, feeds.changed]
					: [feeds[loading]];
	const needed = pages.find((page) => page.kind === "ready" && page.moreAfter);
	const rejected = pages.find((page) => page.kind === "failed");
	const waiting = pages.some((page) => page.kind === "loading");
	useEffect(() => {
		if (!loading || pending || waiting) return;
		if (rejected) {
			fail([rejected.error]);
			load(undefined);
			return;
		}
		if (needed?.kind === "ready") {
			void run(needed.more).then((result) => {
				if (result.kind === "failed") {
					fail([result.error]);
					load(undefined);
				}
			});
			return;
		}
		const ids = byGroup.get(loading)?.map((i) => i.id) ?? [];
		anchor.current = ids[0];
		select(new Set([...(selection ?? []), ...ids]));
		load(undefined);
	}, [loading, pending, waiting, rejected, needed, run, byGroup, selection]);
	function pickGroup(group: Section) {
		if (!busy) {
			ask(undefined);
			fail([]);
			load(group);
		}
	}
	function finish(error?: string) {
		if (!job) return;
		const { index, items } = job;
		const errors = new Map(job.errors);
		if (error !== undefined) errors.set(items[index].id, error);
		if (index + 1 < items.length) {
			setJob({ ...job, index: index + 1, errors });
			return;
		}
		const remaining = new Set(selection);
		for (const { id } of items) if (!errors.has(id)) remaining.delete(id);
		fail(items.filter((r) => errors.has(r.id)).map((r) => `${r.name || r.id}: ${errors.get(r.id)}`));
		setJob(undefined);
		select(remaining.size ? remaining : undefined);
		anchor.current = undefined;
	}
	return {
		active,
		enter: () => select(new Set()),
		loading,
		pickGroup,
		selection,
		anchor,
		rows,
		selected,
		byGroup,
		model: decorated,
		toggle,
		exit,
		busy,
		place,
		job,
		setJob,
		finish,
		errors,
		confirm,
		ask,
	};
}
export function BulkProvider({ children, ...input }: Input & { children: ReactNode }) {
	return <Bulk.Provider value={useSelectionState(input)}>{children}</Bulk.Provider>;
}
export function useBulkRow(id: WorkspaceId) {
	const { active, selection, model, rows, toggle, anchor, busy } = useContext(Bulk)!;
	const checked = selection?.has(id);
	function click(event: MouseEvent<HTMLElement>) {
		if (!active && !event.metaKey && !event.ctrlKey && !event.shiftKey) return;
		if (!event.currentTarget.contains(event.target as Node)) return;
		if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
		event.stopPropagation();
		if (event.shiftKey && anchor.current) {
			// Only mounted cards participate in a range; collapsed groups stay untouched.
			const root = event.currentTarget.closest("[data-sidebar-sessions]");
			const visible = Array.from(
				root?.querySelectorAll<HTMLElement>("[data-bulk-id]") ?? [],
				(el) => el.dataset.bulkId,
			);
			const a = visible.indexOf(anchor.current),
				b = visible.indexOf(id);
			if (a >= 0 && b >= 0) {
				toggle(visible.slice(Math.min(a, b), Math.max(a, b) + 1) as WorkspaceId[], true);
				return;
			}
		}
		toggle([id]);
	}
	return {
		active,
		model,
		props: {
			"data-bulk-active": active || undefined,
			"data-bulk-id": id,
			"data-bulk-selected": checked || undefined,
			onClickCapture: click,
		},
		checkbox: active ? (
			<input
				className={styles.box}
				type="checkbox"
				readOnly
				checked={!!checked}
				aria-label={rows.get(id)?.name || id}
				disabled={busy}
			/>
		) : null,
	};
}
export function BulkEntry() {
	const { active, enter, rows } = useContext(Bulk)!;
	const { t } = useMessages(messages);
	const { t: label } = useMessages(bulkMessages);
	if (active || !rows.size) return null;
	return <SectionAction icon="select" label={t("selectShort")} title={label("select")} onClick={enter} />;
}
export function BulkGroup({ group }: { group: Section }) {
	const { active, byGroup, selection, toggle, busy, pickGroup } = useContext(Bulk)!;
	const { t } = useMessages(bulkMessages);
	const { t: label } = useMessages(messages);
	const items = byGroup.get(group);
	if (!active || !items?.length) return null;
	const count = items.filter((r) => selection?.has(r.id)).length;
	return (
		<button
			className={styles.group}
			type="button"
			disabled={busy}
			onClick={() => (count === items.length ? toggle(items.map((r) => r.id)) : pickGroup(group))}
		>
			{label(group)} · {count}/{items.length}
			<span>{t(count === items.length ? "clear" : "all")}</span>
		</button>
	);
}

// One mounted worker per step, even for collapsed groups. Don't retain holds for the entire batch.
function Step({ item, command }: { item: Item; command: Command }) {
	const { model, place, finish } = useContext(Bulk)!;
	const { t } = useMessages(bulkMessages);
	const { id, parent, entry } = item;
	const own = model.source.useFacts(command === "archive" ? id : undefined);
	const above = model.source.useFacts(command === "archive" || command === "restore" ? parent : undefined);
	const marks = useHeld(MyMarks, {}, []);
	const writer = marks.kind === "ready" ? marks.held : undefined;
	const { overlap } = useAction(writer);
	const started = useRef(false);
	useEffect(() => {
		if (started.current) return;
		if (
			(command === "archive" && own.kind === "loading") ||
			((command === "archive" || command === "restore") && above.kind === "loading") ||
			(command === "read" && marks.kind === "loading")
		)
			return;
		started.current = true;
		void overlap(async (ctx) => {
			if (command === "restore") {
				const move = above.kind === "ready" && above.value.may.move;
				if (!move) return false;
				await move.archiveWorkspace({ workspace: id, archived: false }, ctx);
			} else if (entry) {
				const { row } = entry;
				if (command === "archive") {
					// The built-in action also navigates away if this is the open session.
					const menu = model.menus.menu(
						{
							kind: "workspace",
							workspace: id,
							workspaceKind: row.kind,
							name: row.name,
							access: undefined,
							path: [parent, id],
							presence: {
								kind: "present",
								touchedAt: row.touchedAt,
								attention: row.attention,
								summary: row.summary,
								marks: row.marks,
							},
						},
						{ own, parent: above, sessions: { kind: "unavailable", why: undefined } },
					);
					const archive = menu.kind === "ready" && menu.end.find((i) => i.id === "pi.coding.archive");
					if (!archive || archive.kind !== "run") return false;
					await archive.run(ctx);
				} else if (command === "read") {
					if (!writer) return false;
					const value = row.summary?.answeredAt;
					if (typeof value === "number" && value > Number(row.marks[ReadAt.name] ?? 0))
						await writer.plain.set({ workspace: id, row: id, mark: ReadAt.name, value }, ctx);
				} else {
					if (!place) return false;
					await place(id, command, row.touchedAt, ctx);
				}
			} else return false;
			return true;
		}).then((result) =>
			finish(result.kind === "failed" ? result.error : result.value ? undefined : t("unavailable")),
		);
	}, [command, id, entry, parent, model, place, finish, above, own, marks.kind, writer, overlap, t]);
	return null;
}
export function BulkBar() {
	const { active, selected, job, loading, setJob, exit, errors, confirm, ask, place } = useContext(Bulk)!;
	const { t } = useMessages(bulkMessages);
	const { t: label } = useMessages(messages);
	if (!active) return null;
	const live = selected.filter((r) => r.entry);
	const archived = selected.filter((r) => !r.entry);
	const running = live.filter((r) => r.entry?.facts.working);
	function start(command: Command) {
		if (job) return;
		const items = command === "restore" ? archived : live;
		if (!items.length) return;
		if (command !== "restore" && running.length && confirm !== command) {
			ask(command);
			return;
		}
		ask(undefined);
		setJob({ command, items, index: 0, errors: new Map() });
	}
	return (
		<div className={styles.bar} data-bulk-bar="">
			<strong aria-live="polite">
				{t("selected")} · {selected.length}
			</strong>
			{!job && (
				<button type="button" onClick={exit} title={t("exit")}>
					{t("exit")} ⎋
				</button>
			)}
			{loading ? (
				<span>{label("loading")}</span>
			) : job ? (
				<>
					<span>
						{t("busy")} {job.index + 1}/{job.items.length}
					</span>
					<Step key={job.items[job.index].id} item={job.items[job.index]} command={job.command} />
				</>
			) : confirm ? (
				<>
					<div role="alert" className={styles.list}>
						{t("warning")} {running.map((r) => r.name || r.id).join(", ")}
					</div>
					<button type="button" onClick={() => start(confirm)}>
						{t("proceed")} ·{" "}
						{confirm === "archive" || confirm === "read" || confirm === "restore" ? t(confirm) : label(confirm)}
					</button>
					<button type="button" onClick={() => ask(undefined)}>
						{label("cancel")}
					</button>
				</>
			) : (
				<>
					<div className={styles.controls}>
						{!!live.length && (
							<>
								<button type="button" onClick={() => start("archive")}>
									{t("archive")} ({live.length})
								</button>
								<button type="button" disabled={!place} onClick={() => start("pinned")}>
									{t("pin")}
								</button>
								<button type="button" onClick={() => start("read")}>
									{t("read")}
								</button>
								<select
									disabled={!place}
									aria-label={t("move")}
									value=""
									onChange={(e) => start(e.target.value as Group)}
								>
									<option disabled value="">
										{t("move")}
									</option>
									{order.map((g) => (
										<option key={g} value={g}>
											{label(g)}
										</option>
									))}
								</select>
							</>
						)}
						{!!archived.length && (
							<button type="button" onClick={() => start("restore")}>
								{t("restore")} ({archived.length})
							</button>
						)}
					</div>
					{!!errors.length && (
						<div className={styles.list} role="alert">
							{t("failed")} ({errors.length})<br />
							{errors.join("\n")}
						</div>
					)}
				</>
			)}
		</div>
	);
}
