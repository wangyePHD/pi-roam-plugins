import { arr, str } from "@earendil-works/pi-roam/v1";
import { CheckIcon, plugin, useAction, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import b from "./bulk.module.css";
import { bulkMessages } from "./bulk-messages.ts";
import { messages } from "./messages.ts";
import s from "./rooms-panel.module.css";
import { RailGlyph } from "./section-head.tsx";

type Row = Extract<RailRow, { kind: "thing" }>;
const web = plugin("tswy.sidebar");
// Rooms are things, not session workspaces. Keep personal grouping in the rail, never hide a shared thing for others.
const pins = web.pageSlot<string[]>("room-pins", { initial: [], stored: { version: 1, schema: arr(str()) } });
const archives = web.pageSlot<string[]>("room-archives", { initial: [], stored: { version: 1, schema: arr(str()) } });
export function useRoomBulk(model: RailModel, all: Row[], editing: boolean) {
	const { t } = useMessages(messages);
	const { t: bulk } = useMessages(bulkMessages);
	const root = model.rootPath[0] ?? model.root;
	const [pinned, pin] = usePageSlot(pins, root);
	const [archived, archive] = usePageSlot(archives, root);
	const [show, setShow] = useState(false);
	const [ids, setIds] = useState<Set<string>>();
	const anchor = useRef<string>(undefined);
	const [confirm, ask] = useState<Row[]>();
	const [errors, fail] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const status = useRef(new Map<string, string>());
	const places = useRef(new Map<string, { facts: ReturnType<RailModel["source"]["useFacts"]>; row: Row }>()).current;
	const own = model.source.useFacts(ids ? root : undefined);
	const action = useAction();
	const active = ids !== undefined;
	const saved = all.filter((row) => archived.includes(row.thing));
	const showing = show && saved.length > 0;
	const rows = showing
		? saved
		: all
				.filter((row) => !archived.includes(row.thing))
				.sort((a, b) => Number(pinned.includes(b.thing)) - Number(pinned.includes(a.thing)));
	const selected = rows.filter((row) => ids?.has(row.thing));
	const every = selected.length === rows.length;
	const allPinned = selected.every((row) => pinned.includes(row.thing));
	function update(next?: Set<string>) {
		setIds(next);
		ask(undefined);
		fail([]);
		if (!next) anchor.current = undefined;
	}
	useEffect(() => {
		if (!active || busy) return;
		function key(e: KeyboardEvent) {
			if (e.defaultPrevented || e.isComposing) return;
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				if (confirm) ask(undefined);
				else update();
			} else if (
				(e.metaKey || e.ctrlKey) &&
				e.key.toLowerCase() === "a" &&
				!confirm &&
				!(
					e.target instanceof Element &&
					e.target.closest("input:not([type=checkbox]),textarea,[contenteditable=true]")
				)
			) {
				e.preventDefault();
				e.stopPropagation();
				update(new Set(rows.map((r) => r.thing)));
			}
		}
		document.addEventListener("keydown", key, true);
		return () => document.removeEventListener("keydown", key, true);
	});
	const decorated = useMemo<RailModel>(
		() => ({
			...model,
			menus: {
				...model.menus,
				menu(row, levels) {
					const menu = model.menus.menu(row, levels);
					if (menu.kind !== "ready" || active || editing || row.kind !== "thing") return menu;
					return {
						...menu,
						items: [
							...menu.items,
							{
								kind: "run",
								title: bulkMessages.message("selectRooms"),
								icon: CheckIcon,
								id: "tswy.sidebar.select-rooms",
								danger: false,
								async run() {
									anchor.current = row.thing;
									setIds(new Set([row.thing]));
								},
							},
						],
					};
				},
			},
		}),
		[model, active, editing],
	);
	function click(event: MouseEvent<HTMLElement>, id: string) {
		if (
			editing ||
			(!active && !event.metaKey && !event.ctrlKey && !event.shiftKey) ||
			!event.currentTarget.contains(event.target as Node)
		)
			return;
		if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
		event.stopPropagation();
		if (busy || confirm) return;
		const next = new Set<string>(selected.map((r) => r.thing));
		const start = rows.findIndex((r) => r.thing === anchor.current);
		const end = rows.findIndex((r) => r.thing === id);
		if (event.shiftKey && start >= 0 && end >= 0) {
			for (const row of rows.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(row.thing);
		} else {
			if (!next.delete(id)) next.add(id);
			anchor.current = id;
		}
		update(next);
	}
	function change(kind: "pin" | "archive") {
		const chosen = new Set<string>(selected.map((r) => r.thing));
		const add = kind === "pin" ? !allPinned : !showing;
		const set = kind === "pin" ? pin : archive;
		set((old) => (add ? [...new Set([...old, ...chosen])] : old.filter((id) => !chosen.has(id))));
		if (kind === "archive" && showing && every) setShow(false);
		update();
	}
	async function remove() {
		if (!confirm || busy || own.kind !== "ready") return;
		setBusy(true);
		const remaining = new Set<string>();
		const messages: string[] = [];
		for (const row of confirm) {
			const state = status.current.get(row.thing);
			const place = places.get(row.thing);
			if (
				row.workspace !== root &&
				(!place || place.facts.kind !== "ready" || place.row.workspace !== row.workspace)
			) {
				remaining.add(row.thing);
				messages.push(`${row.name}: ${bulk("waitPermissions")}`);
				continue;
			}
			const menu = model.menus.menu(place?.row ?? row, {
				own: place?.facts ?? own,
				parent: { kind: "unavailable", why: undefined },
				sessions: { kind: "unavailable", why: undefined },
			});
			const item = menu.kind === "ready" && menu.end.find((i) => i.id === "pi.coding.remove");
			const dialog = item && item.kind === "dialog" && item.dialog;
			let error: string | undefined;
			if (state === "running") error = bulk("skipped");
			else if (!state || !dialog || dialog.kind !== "remove") error = bulk("unavailable");
			else {
				const result = await action.run((ctx) => dialog.remove(ctx));
				if (result.kind !== "done") error = result.kind === "failed" ? result.error : bulk("notDeleted");
			}
			if (error) {
				remaining.add(row.thing);
				messages.push(`${row.name}: ${error}`);
			}
		}
		const removed = new Set<string>(confirm.map((row) => row.thing).filter((id) => !remaining.has(id)));
		pin((old) => old.filter((id) => !removed.has(id)));
		archive((old) => old.filter((id) => !removed.has(id)));
		update(remaining.size ? remaining : undefined);
		fail(messages);
		setBusy(false);
	}
	const bar = active && (
		<div className={`${b.bar} ${s.bulk}`} data-room-bulk="">
			<strong aria-live="polite">
				{busy ? `${bulk("busy")}…` : `${bulk("selected")} ${selected.length} / ${rows.length}`}
			</strong>
			{!busy && (
				<>
					<button type="button" onClick={() => update()}>
						{bulk("exit")}
					</button>
					{confirm ? (
						<>
							<div role="alert" className={b.list}>
								{bulk("deleteWarning")}
								{"\n"}
								{confirm.map((r) => r.name).join("\n")}
							</div>
							<button type="button" onClick={() => ask(undefined)}>
								{t("cancel")}
							</button>
							<button
								className={s.danger}
								type="button"
								disabled={own.kind !== "ready"}
								onClick={() => void remove()}
							>
								{bulk("confirmDelete").replace("%n", String(confirm.length))}
							</button>
						</>
					) : (
						<div className={b.controls}>
							<button type="button" onClick={() => update(new Set(every ? [] : rows.map((r) => r.thing)))}>
								{bulk(every ? "clearRooms" : "allRooms")}
							</button>
							{selected.length > 0 && (
								<>
									{!showing && (
										<button type="button" onClick={() => change("pin")}>
											{bulk(allPinned ? "unpin" : "pin")}
										</button>
									)}
									<button type="button" onClick={() => change("archive")}>
										{showing ? t("restore") : bulk("archive")}
									</button>
									{own.kind === "ready" && own.value.may.move && (
										<button className={s.danger} type="button" onClick={() => ask(selected)}>
											{bulk("delete")}
										</button>
									)}
								</>
							)}
						</div>
					)}
					{errors.length > 0 && (
						<div role="alert" className={b.list}>
							{errors.join("\n")}
						</div>
					)}
				</>
			)}
		</div>
	);
	return {
		model: decorated,
		places,
		rows,
		active,
		showing,
		pinned,
		status: status.current,
		bar,
		busy,
		ids,
		click,
		enter: () => update(new Set()),
		archiveLink: !editing && !active && saved.length > 0 && (
			<button type="button" className={s.archives} onClick={() => setShow(!showing)}>
				{showing ? (
					`← ${t("backRooms")}`
				) : (
					<>
						<RailGlyph name="archived" />
						{t("archived")} <span>{saved.length}</span>
					</>
				)}
			</button>
		),
	};
}
