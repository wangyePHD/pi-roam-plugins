import { Button, TextArea } from "@earendil-works/elanor-react";
import { sessionOf, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowUpwardIcon,
	CloseIcon,
	createPortal,
	EditSquareIcon,
	ErrorLine,
	FolderIcon,
	Popover,
	useAction,
	useHost,
	useLocate,
	useMessages,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useReducer, useRef, useState } from "react";
import { ProjectGlyph, useProjectLooks } from "./appearance.tsx";
import { useImeGuard } from "./ime.ts";
import { messages } from "./messages.ts";
import { targetOf } from "./preview.tsx";
import styles from "./quick-send.module.css";

type Target = NonNullable<ReturnType<typeof targetOf>> & { end: HTMLElement };
type Draft = { text: string; request?: { conversation: string; id: string }; pending?: boolean; failed?: boolean };
// A single trigger in the hovered native row, before its time/menu. Keep that row fixed while composing.
export function QuickSend({ rail, root }: { rail: RefObject<HTMLElement | null>; root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const [target, setTarget] = useState<Target>();
	const [drafts] = useState(() => new Map<WorkspaceId, Draft>());
	const [, refresh] = useReducer((n) => n + 1, 0);
	const field = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const nav = rail.current;
		if (!nav || popup.open) return;
		function hover(event: PointerEvent) {
			if (event.buttons || event.pointerType === "touch") return;
			const next = targetOf(event.target);
			if (!next) {
				setTarget(undefined);
				return;
			}
			// LineEnd groups the status and menu inside a cell. Insert a sibling of the cell, not a child of the link.
			const end = next.anchor.querySelector<HTMLElement>("[data-coding-status]")?.parentElement?.parentElement;
			setTarget((old) =>
				end && next.anchor.contains(end)
					? old?.end === end && old.workspace === next.workspace
						? old
						: { ...next, end }
					: undefined,
			);
		}
		function clear() {
			setTarget(undefined);
		}
		nav.addEventListener("pointerover", hover);
		nav.addEventListener("pointerleave", clear);
		nav.addEventListener("dragstart", clear);
		nav.addEventListener("contextmenu", clear);
		return () => {
			nav.removeEventListener("pointerover", hover);
			nav.removeEventListener("pointerleave", clear);
			nav.removeEventListener("dragstart", clear);
			nav.removeEventListener("contextmenu", clear);
		};
	}, [rail, popup.open]);
	if (!target) return null;
	const close = () => {
		popup.onOpenChange(false);
		setTarget(undefined);
	};
	return (
		<Popover.Root popup={{ ...popup, onOpenChange: (open) => (open ? popup.onOpenChange(true) : close()) }}>
			{createPortal(
				<Popover.Trigger
					data-quick-send={target.workspace}
					className={styles.trigger}
					aria-label={t("quickSend")}
					title={t("quickSend")}
				>
					<EditSquareIcon />
				</Popover.Trigger>,
				target.end,
			)}
			<Popover.Portal>
				<Popover.Positioner side="right" align="start" sideOffset={44} collisionPadding={10}>
					<Popover.Popup
						className={styles.panel}
						data-quick-panel={target.workspace}
						aria-label={t("quickSend")}
						initialFocus={field}
						finalFocus={false}
					>
						{popup.open && (
							<Composer
								key={target.workspace}
								target={target}
								root={root}
								drafts={drafts}
								refresh={refresh}
								field={field}
								close={close}
							/>
						)}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
function Composer({
	target,
	root,
	drafts,
	refresh,
	field,
	close,
}: {
	target: Target;
	root: WorkspaceId;
	drafts: Map<WorkspaceId, Draft>;
	refresh: () => void;
	field: RefObject<HTMLTextAreaElement | null>;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const host = useHost();
	const action = useAction();
	const ime = useImeGuard();
	const id = target.workspace,
		session = sessionOf(id);
	const main = useMainConversation(session);
	const place = useLocate({ kind: "workspace", workspace: id });
	const parent = place.kind === "ready" ? place.path.at(-2) : undefined;
	const looks = useProjectLooks(root);
	const look = parent && looks.get(parent.workspace);
	const hold = useWorkspace(id, ["activity", "info"]);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const working =
		data?.activity.attention === "working" ||
		data?.activity.summary?.run === "busy" ||
		Number(data?.activity.summary?.busy) > 0;
	const draft: Draft = drafts.get(id) ?? { text: "" };
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	function update(next: Draft) {
		if (next.text) drafts.set(id, next);
		else drafts.delete(id);
		refresh();
	}
	const ready = !!data && main.kind === "ready" && place.kind === "ready";
	async function submit() {
		if (!ready || main.kind !== "ready" || !draft.text.trim() || drafts.get(id)?.pending) return;
		const conversation = main.main;
		const request = draft.request?.conversation === conversation ? draft.request : { conversation, id: uuidv7() };
		const text = draft.text;
		update({ text, request, pending: true });
		const answer = await action.run((context) =>
			host.root(async (ctx) => {
				const feed = await ctx.get(AgentConversation, { session, conversation });
				if (!feed.submit) return false;
				await feed.submit({ parts: [text], whenBusy: "followUp", requestId: request.id }, ctx);
				return true;
			}, context),
		);
		if (answer.kind === "done" && answer.value) {
			drafts.delete(id);
			refresh();
			if (mounted.current) close();
		} else {
			const retry = { text, request, failed: true };
			drafts.set(id, retry);
			refresh();
			if (mounted.current) {
				field.current?.focus({ preventScroll: true });
			}
		}
	}
	const unavailable = [main.kind, place.kind, hold.kind].some((k) => k === "failed" || k === "unavailable");
	return (
		<>
			<div className={styles.head}>
				<span>{data?.info.name || target.title}</span>
				<Popover.Close aria-label={t("cancel")}>
					<CloseIcon />
				</Popover.Close>
			</div>
			{place.kind === "ready" && (
				<div className={styles.project}>
					{parent && look ? <ProjectGlyph value={look} name={parent.name} small /> : <FolderIcon />}
					{parent?.name || t("root")}
				</div>
			)}
			<TextArea
				ref={field}
				rows={4}
				aria-label={t("quickHint")}
				placeholder={t("quickHint")}
				readOnly={!!draft.pending}
				value={draft.text}
				onValueChange={(text) => update({ text })}
				{...ime.handlers}
				onKeyDown={(event) => {
					if (ime.composing(event)) {
						// A trailing Enter after WebKit's compositionend is not a newline either.
						if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
							event.preventDefault();
						event.stopPropagation();
						return;
					}
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						close();
					}
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						event.stopPropagation();
						if (!event.repeat) void submit();
					}
				}}
			/>
			{working && <div className={styles.queue}>{t("quickQueue")}</div>}
			<ErrorLine text={draft.failed ? t("quickError") : unavailable ? t("unavailable") : undefined} />
			<div className={styles.footer}>
				<span>{t("quickKeys")}</span>
				<Button
					type="button"
					disabled={!ready || !draft.text.trim() || !!draft.pending}
					iconStart={<ArrowUpwardIcon />}
					onClick={() => void submit()}
				>
					{t(draft.pending ? "quickSending" : "quickSendNow")}
				</Button>
			</div>
		</>
	);
}
