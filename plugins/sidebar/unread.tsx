import { NO_TIME, type SelectionRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useLocate, useMessages, useSelection } from "@earendil-works/pi-roam/v1/web";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf, SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { MainClock } from "./agents.tsx";
import { messages } from "./messages.ts";
import { lists, pin, sidebarPlugin } from "./plugin.ts";
import styles from "./rail.module.css";

type Session = SelectionRow<WorkspaceId>;
// The transcript owns ReadAt. Also cover a first answer before a reader has a stored mark.
export function unreadAnswer(row: Pick<Session, "attention" | "marks" | "summary">) {
	const status = markOf(row);
	return (
		status === "unread" ||
		(status === "idle" && row.marks[ReadAt.name] === undefined && Number(row.summary?.answeredAt) > NO_TIME)
	);
}
const screen = sidebarPlugin.id("unread-counts");
export function useUnread(root: WorkspaceId) {
	const list = useSelection(lists.answers, { workspace: root, screen });
	const { overlap } = useAction();
	const requested = useRef<string>(undefined);
	const more = list.kind === "ready" && list.moreAfter ? list.more : undefined;
	const cursor = list.kind === "ready" ? `${root}:${list.rows.length}:${list.rows.at(-1)?.row}` : "";
	useEffect(() => {
		if (!more) {
			requested.current = undefined;
			return;
		}
		if (requested.current === cursor) return;
		requested.current = cursor;
		void overlap(more);
	}, [cursor, more, overlap]);
	const rows = list.kind === "ready" ? list.rows : undefined;
	return useMemo(() => rows?.filter(unreadAnswer) ?? [], [rows]);
}

export function UnreadCount({ count }: { count: number }) {
	const { t } = useMessages(messages);
	const label = `${t("unreadCount")}: ${count}`;
	return (
		<span className={styles.unreadCount} data-sidebar-unread={count} title={label} aria-label={label} role="img">
			{count}
		</span>
	);
}
const Counts = createContext<ReadonlyMap<WorkspaceId, number>>(new Map());
type Paths = Map<WorkspaceId, readonly WorkspaceId[]>;
function ParentPath({ parent, update }: { parent: WorkspaceId; update: React.Dispatch<React.SetStateAction<Paths>> }) {
	const location = useLocate({ kind: "workspace", workspace: parent });
	const path = location.kind === "ready" ? location.path : undefined;
	useEffect(() => {
		if (!path) return;
		update((old) =>
			new Map(old).set(
				parent,
				path.map((p) => p.workspace),
			),
		);
		return () =>
			update((old) => {
				const next = new Map(old);
				next.delete(parent);
				return next;
			});
	}, [parent, path, update]);
	return null;
}
// One lookup per distinct parent with unread replies, even for a deeply folded tree.
export function ProjectCounts({ root, children }: { root: WorkspaceId; children: ReactNode }) {
	const rows = useUnread(root);
	const [paths, update] = useState<Paths>(() => new Map());
	const parents = new Set<WorkspaceId>();
	const counts = new Map<WorkspaceId, number>();
	for (const row of rows) {
		if (row.marks[pin.name] === true) continue;
		parents.add(row.parent);
		for (const id of paths.get(row.parent) ?? [row.parent]) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return (
		<Counts.Provider value={counts}>
			{Array.from(parents, (parent) => (
				<ParentPath key={parent} parent={parent} update={update} />
			))}
			{children}
		</Counts.Provider>
	);
}

// Only decorate the native status slot. Keep the native menu, time, running comet and failure reason.
export function useUnreadRail(model: RailModel, projects = false): RailModel {
	return useMemo(() => {
		function ProjectMark({ row }: { row: RailRow }) {
			const folded = model.state.useOpening(row.workspace) === "folded";
			const count = useContext(Counts).get(row.workspace);
			const Mark = model.look(row).mark;
			return folded && count ? <UnreadCount count={count} /> : Mark ? <Mark row={row} /> : null;
		}
		function ProjectRunning({ row }: { row: RailRow }) {
			const Mark = model.look(row).mark;
			return (
				<>
					<MainClock row={row} />
					{Mark ? <Mark row={row} /> : null}
				</>
			);
		}
		function FirstAnswer() {
			return <SessionMark status="unread" reason={undefined} />;
		}
		return {
			...model,
			look(row) {
				const look = model.look(row);
				if (row.kind !== "workspace" || row.presence.kind !== "present") return look;
				if (row.workspaceKind === SessionWorkspace.name) {
					if (projects && row.presence.attention === "working" && row.presence.summary?.run !== "failed")
						return { ...look, mark: ProjectRunning };
					return row.presence.marks[ReadAt.name] === undefined && unreadAnswer(row.presence)
						? { ...look, mark: FirstAnswer }
						: look;
				}
				return look.lead === "fold" ? { ...look, mark: ProjectMark } : look;
			},
		};
	}, [model, projects]);
}
