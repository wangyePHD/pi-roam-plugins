import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ConversationChoice, ROOT_MAIN, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import {
	CallSplitIcon,
	ComputerIcon,
	createPortal,
	FolderIcon,
	MemoryIcon,
	useHeld,
	useLocate,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProjectGlyph, useProjectLooks } from "./appearance.tsx";
import { messages } from "./messages.ts";
import styles from "./preview.module.css";
import { type PreviewCache, useBranch, useExcerpt } from "./preview-data.ts";
import { Elapsed } from "./runtime-clock.tsx";

type Target = { anchor: HTMLElement; workspace: WorkspaceId; title: string };
// The same native row link is drawn in flat cards, pinned items and nested project sessions.
export function targetOf(node: EventTarget | null): Target | undefined {
	if (!(node instanceof Element)) return;
	const item = node.closest<HTMLElement>("[data-sidebar-session],[data-coding-pinned-item],[data-coding-item-of]");
	if (!item || item.hasAttribute("data-bulk-active") || item.dataset.codingItemOf === "place") return;
	const link = item.querySelector<HTMLElement>("a[data-coding-row]");
	const workspace = link?.dataset.codingRow as WorkspaceId | undefined;
	const anchor = item.hasAttribute("data-sidebar-session") ? item : link?.parentElement;
	if (!anchor?.contains(node) || !workspace) return;
	return { anchor, workspace, title: link?.querySelector("[data-coding-row-name]")?.textContent ?? "" };
}
export function HoverPreview({ rail, root }: { rail: RefObject<HTMLElement | null>; root: WorkspaceId }) {
	const card = useRef<HTMLDivElement>(null);
	const [target, setTarget] = useState<Target>();
	const [leaving, setLeaving] = useState(false);
	const [cache] = useState<PreviewCache>(() => new Map());
	useEffect(() => {
		const nav = rail.current;
		if (!nav) return;
		let pending: Target | undefined, shown: Target | undefined;
		let timer: number | undefined, close: number | undefined, remove: number | undefined;
		function stop() {
			window.clearTimeout(timer);
			pending = undefined;
		}
		function keep() {
			window.clearTimeout(close);
			window.clearTimeout(remove);
			setLeaving(false);
		}
		function dismiss() {
			stop();
			keep();
			shown = undefined;
			setTarget(undefined);
		}
		function leave() {
			if (!shown) return;
			window.clearTimeout(close);
			close = window.setTimeout(() => {
				setLeaving(true);
				remove = window.setTimeout(() => {
					shown = undefined;
					setTarget(undefined);
				}, 130);
			}, 210);
		}
		function over(event: PointerEvent) {
			if (event.pointerType === "touch" || event.buttons || !(event.target instanceof Node)) return;
			if (!shown && !pending && !nav?.contains(event.target)) return;
			if (
				event.target instanceof Element &&
				event.target.closest("[data-quick-send],[data-agent-fold],[data-model-logo]")
			) {
				dismiss();
				return;
			}
			if (card.current?.contains(event.target)) {
				stop();
				keep();
				return;
			}
			const next = nav?.contains(event.target) ? targetOf(event.target) : undefined;
			if (next && next.anchor === shown?.anchor) {
				stop();
				keep();
				return;
			}
			if (next && next.anchor === pending?.anchor) return;
			stop();
			if (
				shown &&
				event.relatedTarget instanceof Node &&
				(shown.anchor.contains(event.relatedTarget) || card.current?.contains(event.relatedTarget))
			)
				leave();
			if (!next) return;
			pending = next;
			timer = window.setTimeout(() => {
				pending = undefined;
				if (
					!next.anchor.isConnected ||
					document.querySelector(
						'[role="menu"],[role="dialog"],[data-quick-panel],[data-sidebar-sessions] [data-lifted]',
					)
				)
					return;
				keep();
				shown = next;
				setTarget(next);
			}, 400);
		}
		function down(e: Event) {
			if (!(e.target instanceof Node && card.current?.contains(e.target))) dismiss();
		}
		function key(e: KeyboardEvent) {
			if (e.key === "Escape") dismiss();
		}
		function scroll(e: Event) {
			if (
				e.target instanceof Node &&
				(e.target === document || nav?.contains(e.target) || e.target.contains(nav ?? null))
			)
				dismiss();
		}
		function out(e: PointerEvent) {
			if (!e.relatedTarget) {
				stop();
				leave();
			}
		}
		const events = new AbortController();
		const options = { capture: true, signal: events.signal };
		document.addEventListener("pointerover", over, options);
		document.addEventListener("pointerout", out, options);
		for (const type of ["pointerdown", "dragstart", "contextmenu"]) document.addEventListener(type, down, options);
		document.addEventListener("keydown", key, options);
		document.addEventListener("scroll", scroll, options);
		window.addEventListener("blur", dismiss, { signal: events.signal });
		return () => {
			events.abort();
			stop();
			window.clearTimeout(close);
			window.clearTimeout(remove);
		};
	}, [rail]);
	useLayoutEffect(() => {
		const box = card.current;
		const nav = rail.current;
		if (!box || !nav || !target) return;
		function position() {
			if (!box || !nav || !target) return;
			if (!target.anchor.isConnected) {
				setTarget(undefined);
				return;
			}
			const side = nav.getBoundingClientRect(),
				row = target.anchor.getBoundingClientRect();
			const room = window.innerWidth - side.right - 18;
			box.style.maxWidth = room >= 250 ? `${room}px` : "";
			const maxX = window.innerWidth - box.offsetWidth - 10;
			const x =
				side.right + 8 <= maxX
					? side.right + 8
					: side.left - box.offsetWidth - 8 >= 10
						? side.left - box.offsetWidth - 8
						: maxX;
			box.style.left = `${Math.max(10, x)}px`;
			box.style.top = `${Math.max(10, Math.min(row.top, window.innerHeight - box.offsetHeight - 10))}px`;
		}
		position();
		const observer = new ResizeObserver(position);
		observer.observe(box);
		observer.observe(nav);
		observer.observe(target.anchor);
		window.addEventListener("resize", position);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", position);
		};
	}, [rail, target]);
	if (!target) return null;
	return createPortal(
		<div
			key={target.workspace}
			ref={card}
			className={styles.card}
			data-text-context="ui"
			data-session-preview={target.workspace}
			data-leaving={leaving || undefined}
		>
			<Details target={target} cache={cache} root={root} />
		</div>,
		document.body,
	);
}
function Details({ target, cache, root }: { target: Target; cache: PreviewCache; root: WorkspaceId }) {
	const session = sessionOf(target.workspace);
	const where = useLocate({ kind: "workspace", workspace: target.workspace });
	const parent = where.kind === "ready" ? where.path.at(-2) : undefined;
	const looks = useProjectLooks(root);
	const value = parent && looks.get(parent.workspace);
	const hold = useWorkspace(target.workspace, ["info", "activity"]);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<>
			<div className={styles.title}>{data?.info.name || target.title}</div>
			{parent?.kind === Project.name && (
				<div className={styles.project}>
					{value ? <ProjectGlyph name={parent.name} value={value} small /> : <FolderIcon />}
					{parent.name}
				</div>
			)}
			{data && (
				<Conversation
					key={String(data.activity.summary?.main ?? ROOT_MAIN)}
					session={session}
					cache={cache}
					summary={data.activity.summary as SessionSummary | null}
					attention={data.activity.attention}
					asking={target.anchor.hasAttribute("data-asking")}
				/>
			)}
		</>
	);
}
function Conversation({
	session,
	cache,
	summary,
	attention,
	asking,
}: {
	session: SessionId;
	cache: PreviewCache;
	summary: SessionSummary | null;
	attention: string;
	asking: boolean;
}) {
	const main = summary?.main ?? ROOT_MAIN;
	const agent = useSessionAgent(session, ["conversations"]);
	const conversations = agent.kind === "ready" ? agent.held.data.conversations.rows : [];
	const info = conversations.find((c) => c.conversation === main);
	const work = info?.run.kind === "busy" ? info.run : conversations.find((c) => c.run.kind === "busy")?.run;
	const running =
		attention === "working" || work?.kind === "busy" || summary?.run === "busy" || Number(summary?.busy) > 0;
	const status =
		asking || attention === "needs-you"
			? "asking"
			: attention === "failed" || info?.run.kind === "failed"
				? "runFailed"
				: running
					? "working"
					: (info?.run.kind ?? summary?.run) === "stopped"
						? "stopped"
						: "idle";
	const choice = useHeld(ConversationChoice, { session, conversation: main }, ["model"]);
	const model = choice.kind === "ready" ? choice.held.data.model : info?.model;
	const models = useSessionModels(session, "own");
	const spec =
		models.kind === "ready" && model
			? models.rows.find((p) => p.provider === model.provider)?.models.find((m) => m.model === model.model)
			: undefined;
	const machineList = useMachines(session);
	const location = useConversationLocation(session, main);
	const at = location.kind === "ready" ? location.chosen : (info?.location ?? null);
	const machine =
		machineList.kind === "ready" ? machineList.rows.find((m) => m.machine === at?.machine)?.name : undefined;
	const branch = useBranch(cache, session, at);
	const last = useExcerpt(cache, session, main, summary?.answeredAt ?? 0, running);
	const used =
		last?.tokens && spec?.contextWindow && (!last.model || last.model === spec.model)
			? Math.round((last.tokens / spec.contextWindow) * 100)
			: undefined;
	return (
		<PreviewFacts
			status={status}
			start={work?.kind === "busy" ? work.work?.startedAt : undefined}
			model={spec?.name || model?.model}
			machine={machine}
			branch={branch}
			used={used}
			text={last?.text}
		/>
	);
}
export function PreviewFacts({
	status,
	start,
	model,
	machine,
	branch,
	used,
	text,
}: {
	status: "asking" | "runFailed" | "working" | "stopped" | "idle";
	start: number | undefined;
	model: string | undefined;
	machine: string | undefined;
	branch: string | undefined;
	used: number | undefined;
	text: string | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<div className={styles.status} data-state={status}>
				{t(status)}
				{status === "working" && start ? <Elapsed start={start} clock /> : null}
			</div>
			{model && (
				<div className={styles.row}>
					<MemoryIcon />
					{model}
				</div>
			)}
			{machine && (
				<div className={styles.row}>
					<ComputerIcon />
					{machine}
				</div>
			)}
			{branch && (
				<div className={styles.row}>
					<CallSplitIcon />
					{branch}
				</div>
			)}
			{used !== undefined && (
				<div className={styles.usage}>
					<div>
						{t("measuredContext")}
						<span>{used}%</span>
					</div>
					<progress aria-label={t("measuredContext")} value={Math.min(100, used)} max={100} />
				</div>
			)}
			{text && <div className={styles.answer}>{text}</div>}
		</>
	);
}
