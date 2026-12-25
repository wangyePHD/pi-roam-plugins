import { Button, Input } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	createPortal,
	ErrorLine,
	SheetFrame,
	TaskAltIcon,
	useAction,
	useHeld,
	useLocate,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useRef, useState } from "react";
import { useImeGuard } from "./ime.ts";
import { type Draft, p, Todos } from "./plugin.ts";
import styles from "./selection.module.css";

export const selectionMessages = p.messages(
	{
		en: {
			add: "Add to to-dos",
			title: "Title",
			save: "Add",
			cancel: "Cancel",
			trimmed: "Only the first 12,000 characters will be saved.",
			missing: "To-dos unavailable",
			message: "Message",
			chat: "Conversation",
			saved: "Added to to-dos",
		},
		"zh-Hans": {
			add: "加入待办",
			title: "标题",
			save: "添加",
			cancel: "取消",
			trimmed: "仅保存前 12,000 个字符。",
			missing: "待办暂不可用",
			message: "消息",
			chat: "对话",
			saved: "已添加到待办",
		},
		"zh-Hant": {
			add: "加入待辦",
			title: "標題",
			save: "新增",
			cancel: "取消",
			trimmed: "僅儲存前 12,000 個字元。",
			missing: "待辦暫時無法使用",
			message: "訊息",
			chat: "對話",
			saved: "已加入待辦",
		},
	},
	"selection",
);

type Picked = {
	session: SessionId;
	conversation: ConversationKey;
	entry: number | undefined;
	excerpt: string;
	trimmed: boolean;
	x: number;
	y: number;
};
function clip(text: string, max: number) {
	return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}
function closest(node: Node | null, selector: string) {
	return (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(selector);
}
// Attach to the actual pane, never the current route (which may refer to another session in a split view).
function selected(): Picked | undefined {
	const selection = document.getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
	const range = selection.getRangeAt(0);
	const row = closest(range.startContainer, "[data-row-key]");
	const last = closest(range.endContainer, "[data-row-key]");
	const chat = row?.closest<HTMLElement>("[data-transcript]");
	if (
		!row ||
		!last ||
		!chat ||
		last.closest("[data-transcript]") !== chat ||
		closest(range.startContainer, "input,textarea,[contenteditable=true]") ||
		closest(range.endContainer, "input,textarea,[contenteditable=true]")
	)
		return;
	const session =
		chat.closest<HTMLElement>("[data-transcript-session]")?.dataset.transcriptSession ??
		chat.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession;
	const conversation = chat.dataset.transcript;
	if (!session || !conversation || !/^[1-9]\d{0,19}$/.test(conversation)) return;
	const text = selection.toString().trim();
	if (!text) return;
	const rect = range.getBoundingClientRect?.();
	if (!rect) return;
	const bounds = chat.getBoundingClientRect();
	const top = Math.max(0, bounds.top, rect.top),
		bottom = Math.min(innerHeight, bounds.bottom, rect.bottom);
	if (bottom < top) return;
	return {
		session: session as SessionId,
		conversation: conversation as ConversationKey,
		entry: row === last ? committed(row) : undefined,
		excerpt: clip(text, 12000),
		trimmed: text.length > 12000,
		x: Math.min(innerWidth - 92, Math.max(92, (rect.left + rect.right) / 2)),
		y: top > 48 ? top - 44 : Math.min(innerHeight - 42, bottom + 6),
	};
}

// Transcript rows.ts scrollAnchor(): committed answers, user inputs and plugin entries all
// use entry:<id>. Streaming keys are timestamps and must never be treated as entry ids.
function committed(row: HTMLElement) {
	const id = /^entry:([1-9]\d*)$/.exec(row.dataset.scrollAnchor ?? "")?.[1];
	return id && Number.isSafeInteger(Number(id)) ? Number(id) : undefined;
}

function Confirm({ pick, close }: { pick: Picked; close: (saved: boolean) => void }) {
	const { t } = useMessages(selectionMessages);
	const success = useRef(false);
	const { sheet, open } = useDialog(() => close(success.current));
	const [title, setTitle] = useState(() => clip(pick.excerpt.split("\n")[0] ?? "", 200));
	const [request] = useState(() => uuidv7());
	const ime = useImeGuard();
	const place = useLocate({ kind: "workspace", workspace: pick.session });
	const path = place.kind === "ready" ? place.path : [];
	const project = path.findLast((r) => r.kind === Project.name);
	const { entry } = pick;
	const held = useHeld(Todos, {}, []);
	const writer = held.kind === "ready" ? held.held : undefined;
	const action = useAction(writer);
	const disabled = !writer || action.pending || !title.trim() || place.kind === "loading";
	async function save() {
		if (disabled || !writer || success.current) return;
		const item: Draft = {
			title: title.trim(),
			excerpt: pick.excerpt,
			session: pick.session,
			conversation: pick.conversation,
			...(entry && { entry }),
			...(project && { project: project.workspace }),
		};
		const result = await action.run((ctx) => writer.plain.add({ request, via: "selection", items: [item] }, ctx));
		if (result.kind === "done") {
			success.current = true;
			sheet.close();
		}
	}
	if (!open) return null;
	const error =
		action.error ?? (held.kind === "failed" ? held.error : held.kind === "unavailable" ? t("missing") : undefined);
	return (
		<SheetFrame title={t("add")} onClose={sheet.close}>
			<div className={styles.panel} data-todo-confirm="">
				<Input
					aria-label={t("title")}
					autoFocus
					maxLength={200}
					value={title}
					disabled={action.pending}
					onValueChange={setTitle}
					{...ime.handlers}
					onKeyDown={(event) => {
						if (ime.composing(event)) {
							event.stopPropagation();
							return;
						}
						if (event.key === "Enter") {
							event.preventDefault();
							void save();
						}
					}}
				/>
				<div className={styles.source}>
					{[project?.name, path.at(-1)?.name, entry ? `${t("message")} #${entry}` : t("chat")]
						.filter(Boolean)
						.join(" / ")}
				</div>
				<blockquote className={styles.quote}>{pick.excerpt}</blockquote>
				{pick.trimmed && <span>{t("trimmed")}</span>}
				{error && <ErrorLine text={error} />}
				<div className={styles.actions}>
					<Button hierarchy="tertiary" onClick={sheet.close}>
						{t("cancel")}
					</Button>
					<Button disabled={disabled} onClick={() => void save()}>
						{t("save")}
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}

export function SelectionHost() {
	const { t } = useMessages(selectionMessages);
	const [anchor, setAnchor] = useState<Picked>();
	const [pick, setPick] = useState<Picked>();
	const [saved, setSaved] = useState(false);
	useEffect(() => {
		if (pick) return;
		let frame = 0;
		const update = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => setAnchor(selected()));
		};
		const hide = () => {
			cancelAnimationFrame(frame);
			setAnchor(undefined);
		};
		const dismiss = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !e.isComposing) hide();
		};
		document.addEventListener("selectionchange", update);
		document.addEventListener("keydown", dismiss);
		document.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		window.addEventListener("blur", hide);
		return () => {
			cancelAnimationFrame(frame);
			document.removeEventListener("selectionchange", update);
			document.removeEventListener("keydown", dismiss);
			document.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
			window.removeEventListener("blur", hide);
		};
	}, [pick]);
	useEffect(() => {
		if (!saved) return;
		const timer = setTimeout(() => setSaved(false), 1800);
		return () => clearTimeout(timer);
	}, [saved]);
	if (pick)
		return (
			<Confirm
				pick={pick}
				close={(done) => {
					setPick(undefined);
					setSaved(done);
				}}
			/>
		);
	if (anchor)
		return createPortal(
			<button
				type="button"
				data-todo-selection=""
				className={styles.add}
				style={{ left: anchor.x, top: anchor.y }}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => {
					setPick(anchor);
					setAnchor(undefined);
					document.getSelection()?.removeAllRanges();
				}}
			>
				<TaskAltIcon />
				{t("add")}
			</button>,
			document.body,
		);
	return saved ? createPortal(<output className={styles.saved}>{t("saved")}</output>, document.body) : null;
}
