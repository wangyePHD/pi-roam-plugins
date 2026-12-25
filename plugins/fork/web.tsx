import {
	contribute,
	defineFacet,
	Me,
	type SessionId,
	sessionOf,
	Translations,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	LayersIcon,
	pageHold,
	SheetFrame,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction, type RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import styles from "./fork.module.css";
import { Branches, fork, messages, origin } from "./plugin.ts";

type Point = { session: SessionId; key: string; conversation?: string };
let start: ((point: Point) => void) | undefined;
function applies(row: RailRow) {
	return row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name && row.presence.kind === "present";
}
function parent(row: RailRow) {
	if (row.kind !== "workspace" || !applies(row) || row.presence.kind !== "present") return;
	const mark = row.presence.marks[origin.name];
	if (typeof mark === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}:\d+$/i.test(mark))
		return mark.split(":")[0] as WorkspaceId;
	return;
}
const actions: readonly RailAction[] = [
	{
		id: fork.id("new"),
		title: messages.message("create"),
		icon: LayersIcon,
		order: 80,
		appliesTo: applies,
		run: async (row) => {
			setTimeout(() => start?.({ session: sessionOf(row.workspace), key: "tail" }), 0);
		},
	},
	{
		id: fork.id("return"),
		title: messages.message("back"),
		icon: LayersIcon,
		order: 81,
		appliesTo: (row) => !!parent(row),
		run: async (row, _, links) => {
			const workspace = parent(row);
			if (workspace) links.open({ kind: "workspace", workspace });
		},
	},
];
export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, Host);
	composerPart(self, { slot: "below", part: fork.id("buttons"), component: Buttons });
	contribute(host, fork.id("menu"), (scope) => {
		const me = scope.get(Me, {}).me;
		const visible = scope.writable<readonly RailAction[]>([]);
		scope.contribute(CodingRailActions, visible);
		scope.onLive(async (ctx) => {
			for (;;) {
				await until(me, (p) => p.kind === "person" && p.owner, ctx);
				visible.set(actions);
				await until(me, (p) => p.kind !== "person" || !p.owner, ctx);
				visible.set([]);
			}
		});
	});
});
function Host() {
	const [point, set] = useState<Point>();
	useEffect(() => {
		start = set;
		return () => {
			if (start === set) start = undefined;
		};
	}, []);
	return point ? <Dialog point={point} close={() => set(undefined)} /> : null;
}
function Dialog({ point, close }: { point: Point; close: () => void }) {
	const { t } = useMessages(messages);
	const { sheet, open } = useDialog(close);
	const links = useLinks();
	const info = useWorkspace(point.session, ["info"]);
	const remote = useHeld(Branches, {}, []);
	const writer = remote.kind === "ready" ? remote.held : undefined;
	const call = useAction(writer);
	const [edited, set] = useState<string>();
	const name = info.kind === "ready" ? info.held.data.info.name : "";
	const title = edited ?? `${t("prefix")} · ${name}`.slice(0, 200).replace(/[\uD800-\uDBFF]$/, "");
	async function submit() {
		if (!writer || !title.trim() || !name || call.pending) return;
		const result = await call.run((ctx) => writer.plain.create({ ...point, title: title.trim() }, ctx));
		if (result.kind === "done") {
			sheet.close();
			links.open({ kind: "workspace", workspace: result.value });
		}
	}
	if (!open) return null;
	return (
		<SheetFrame
			title={point.key === "tail" ? t("create") : t("fromHere")}
			onClose={() => {
				if (!call.pending) sheet.close();
			}}
		>
			<form
				className={styles.form}
				onSubmit={(e) => {
					e.preventDefault();
					void submit();
				}}
			>
				<label>
					{t("name")}
					<input
						value={title}
						onChange={(e) => set(e.currentTarget.value)}
						maxLength={200}
						disabled={call.pending}
					/>
				</label>
				<div>{point.key === "tail" ? t("full") : t("prefixOnly")}</div>
				<strong>{t("files")}</strong>
				<ErrorLine
					text={
						call.error ??
						(remote.kind === "failed" ? remote.error : info.kind === "failed" ? info.error : undefined)
					}
				/>
				<footer>
					<button type="button" disabled={call.pending} onClick={sheet.close}>
						{t("cancel")}
					</button>
					<button type="submit" disabled={!writer || !name || !title.trim() || call.pending}>
						{call.pending ? t("creating") : t("create")}
					</button>
				</footer>
			</form>
		</SheetFrame>
	);
}
// No shared message-menu API in 1.10. Observe only this composer's own transcript frame.
function Buttons({ where: { session, conversation } }: ComposerButtonProps) {
	const label = useMessages(messages).t("fromHere");
	const anchor = useRef<HTMLSpanElement>(null);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useEffect(() => {
		const frame = anchor.current?.closest<HTMLElement>("[data-coding-session],[data-transcript-session]");
		if (
			!owner ||
			!session ||
			!conversation ||
			!frame ||
			(frame.dataset.codingSession ?? frame.dataset.transcriptSession) !== session
		)
			return;
		function decorate(row: HTMLElement) {
			const key = row.dataset.rowKey;
			if (
				!key ||
				row.closest<HTMLElement>("[data-transcript]")?.dataset.transcript !== conversation ||
				row.querySelector("[data-tswy-fork]")
			)
				return;
			const user = /^e:\d+$/.test(key) && row.querySelector("[data-transcript-user]");
			if (!user && (!/^a:\d+(:\d+)?$/.test(key) || !row.querySelector('[data-transcript-answer="final"]'))) return;
			const button = document.createElement("button");
			button.type = "button";
			button.dataset.tswyFork = user ? "user" : "assistant";
			button.title = label;
			button.setAttribute("aria-label", button.title);
			button.textContent = "⑂";
			button.className = styles.branch;
			button.onclick = () => {
				if (session && row.dataset.rowKey === key) start?.({ session, conversation, key });
			};
			row.append(button);
		}
		function scan(node: Element) {
			const parent = node.closest<HTMLElement>("[data-row-key]");
			if (parent) decorate(parent);
			else node.querySelectorAll<HTMLElement>("[data-row-key]").forEach(decorate);
		}
		scan(frame);
		const observer = new MutationObserver((records) => {
			for (const record of records) {
				if (record.type === "attributes" && record.target instanceof Element) scan(record.target);
				for (const added of record.addedNodes)
					if (added instanceof Element && !added.hasAttribute("data-tswy-fork")) scan(added);
			}
		});
		observer.observe(frame, { childList: true, subtree: true, attributeFilter: ["data-transcript-answer"] });
		return () => {
			observer.disconnect();
			for (const button of frame.querySelectorAll("[data-tswy-fork]")) button.remove();
		};
	}, [owner, session, conversation, label]);
	return owner && session ? <span hidden ref={anchor} /> : null;
}
