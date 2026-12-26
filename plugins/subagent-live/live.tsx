// The subagents above the composer, after the Pi CLI's live subagents widget: a header line with a branch icon,
// the name and the counts, then one tree row per subagent (branch, mark, name, model, rounds and elapsed time) with
// the step it is on under it (`⎿  thinking…`, `⎿  calling read`). A press on a row opens its subagent's tab; Archive
// shows on hover; the header folds the tree for a session and remembers it.

import { bool, NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	CallSplitIcon,
	ChevronRightIcon,
	ErrorLine,
	useAction,
	useMessages,
	usePageSlot,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionAgent, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type OpenConversation, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./live.module.css";
import { messages } from "./messages.ts";

const folded = webPlugin("tswy.subagent-live").pageSlot<boolean>("folded", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

// What the bar reads of the session's agent registry: its subagents and the main conversation.
const READ = ["subagents", "conversations", "main"] as const;
type Held = SessionAgent<typeof READ>;

/** The Pi CLI's braille spinner frames. */
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** A box-drawing marker for a state: running spins, the rest are the CLI's ✓ ✗ ■ ◦. */
function marker(state: State, frame: number, index: number) {
	if (state === "running") return FRAMES[(frame + index) % FRAMES.length];
	if (state === "failed") return "✗";
	if (state === "stopped") return "■";
	if (state === "starting") return "◦";
	return "✓";
}

type State = "running" | "failed" | "stopped" | "done" | "starting";
function stateOf(row: SubagentRow): State {
	const run = row.run;
	if (run.kind === "busy") return "running";
	if (run.kind === "failed") return "failed";
	if (run.kind === "stopped") return "stopped";
	return row.lastActivityAt === NO_TIME ? "starting" : "done";
}

/** Duration as the CLI writes it: 850ms, 12.0s, 1m5s. */
function elapsed(ms: number) {
	const value = Math.max(0, ms);
	if (value < 1000) return `${Math.round(value)}ms`;
	if (value < 60_000) return `${(value / 1000).toFixed(1)}s`;
	return `${Math.floor(value / 60_000)}m${Math.floor((value % 60_000) / 1000)}s`;
}

/** Ticks while any subagent runs (the mark and the clocks); steady at rest. */
function usePulse(active: boolean) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!active) {
			setNow(Date.now());
			return;
		}
		const timer = window.setInterval(() => setNow(Date.now()), 90);
		return () => window.clearInterval(timer);
	}, [active]);
	return now;
}

export function LiveSubagents({ session }: { readonly session: SessionId }) {
	const hold = useSessionAgent(session, READ);
	const open = useOpenConversation();
	if (hold.kind !== "ready" || open === undefined) return null;
	const rows = hold.held.data.subagents.rows;
	if (rows.length === 0) return null;
	return <Live held={hold.held} open={open} rows={rows} session={session} />;
}

function Live({
	session,
	held,
	open,
	rows,
}: {
	readonly session: SessionId;
	readonly held: Held;
	readonly open: OpenConversation;
	readonly rows: readonly SubagentRow[];
}) {
	const { t } = useMessages(messages);
	const bar = useRef<HTMLDivElement>(null);
	const [collapsed, setCollapsed] = usePageSlot(folded, session);
	const action = useAction(held);
	const archiver = held.can.archive;
	const states = rows.map(stateOf);
	const running = states.filter((state) => state === "running").length;
	const now = usePulse(running > 0);
	const frame = Math.floor(now / 90);

	// The host docks this line over the transcript, with room for one line's height. A tree taller than that gets its
	// own room: the transcript's end padding follows the bar's measured height, so its last rows scroll clear of it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: remeasure immediately after folding, before paint.
	useLayoutEffect(() => {
		const element = bar.current;
		if (!element) return;
		const ancestors: HTMLElement[] = [];
		let parent = element.parentElement;
		while (parent && !parent.hasAttribute("data-coding-session")) {
			ancestors.push(parent);
			parent = parent.parentElement;
		}
		if (parent) ancestors.push(parent);
		const apply = () => {
			const value = `calc(${element.getBoundingClientRect().height + 8}px + 2 * var(--semantic-dimension-space-gap-small, 0.5rem))`;
			for (const node of ancestors) node.style.setProperty("--transcript-dock-overlap", value);
		};
		apply();
		const observer = new ResizeObserver(apply);
		observer.observe(element);
		return () => {
			observer.disconnect();
			for (const node of ancestors) node.style.removeProperty("--transcript-dock-overlap");
		};
	}, [collapsed]);

	let failed = 0;
	let stopped = 0;
	let done = 0;
	let starting = 0;
	for (const state of states) {
		if (state === "failed") failed++;
		else if (state === "stopped") stopped++;
		else if (state === "done") done++;
		else if (state === "starting") starting++;
	}
	const total = rows.length;
	const parts: { text: string; tone: string }[] = [];
	if (running > 0) parts.push({ text: t("running", running), tone: "running" });
	if (failed > 0) parts.push({ text: t("failed", failed), tone: "failed" });
	if (stopped > 0) parts.push({ text: t("stopped", stopped), tone: "stopped" });
	if (running === 0 && done > 0) parts.push({ text: t("done", done, total), tone: done === total ? "done" : "plain" });
	if (running === 0 && done === 0 && failed === 0 && stopped === 0 && starting > 0)
		parts.push({ text: t("all", total), tone: "plain" });

	function activity(row: SubagentRow, state: State) {
		if (state === "failed" && row.run.kind === "failed") return t("failedReason", row.run.reason);
		if (state === "stopped")
			return row.run.kind === "stopped" && row.run.reason ? t("stoppedReason", row.run.reason) : t("stoppedPlain");
		if (state === "done") return t("completed");
		if (state === "starting") return t("starting");
		const work = row.run.kind === "busy" ? row.run.work : undefined;
		if (!work) return t("starting");
		switch (work.step.kind) {
			case "thinking":
				return t("thinking");
			case "tools":
				return t("tools", work.step.names.join(" · "));
			case "compacting":
				return t("compacting");
			default:
				return t("working");
		}
	}

	return (
		<div
			className={styles.bar}
			data-subagents-bar=""
			data-live-subagents=""
			ref={bar}
			data-live-subagents-state={running > 0 ? "running" : "resting"}
		>
			<div className={styles.head}>
				<button
					aria-expanded={!collapsed}
					aria-label={`${t("fold")} · ${parts.map((part) => part.text).join(" · ")}`}
					className={styles.toggle}
					data-live-subagents-fold=""
					onClick={() => setCollapsed(!collapsed)}
					title={t("fold")}
					type="button"
				>
					<svg
						aria-hidden="true"
						className={styles.agentsIcon}
						viewBox="0 0 20 20"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.65"
						strokeLinecap="round"
						strokeLinejoin="round"
					>
						<circle cx="10" cy="4" r="2.4" />
						<path d="M10 6.5V10M4 13.5V11a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v2.5" />
						<circle cx="4" cy="16" r="2.4" />
						<circle cx="16" cy="16" r="2.4" />
					</svg>
					<span className={styles.title}>{t("title")}</span>
					<span className={styles.meta}>
						{parts.map((part, i) => (
							<span data-tone={part.tone} key={part.tone}>
								{i > 0 ? " · " : ""}
								{part.text}
							</span>
						))}
					</span>
					<ChevronRightIcon />
				</button>
			</div>
			{collapsed ? null : (
				<div className={styles.tree} data-live-subagents-tree="">
					{rows.map((row, index) => {
						const state = states[index] ?? "done";
						const last = index === rows.length - 1;
						const work = row.run.kind === "busy" ? row.run.work : undefined;
						const stats: string[] = [];
						if (work && work.rounds > 0) stats.push(`⟳ ${work.rounds}`);
						if (work?.startedAt !== undefined) stats.push(elapsed(now - work.startedAt));
						const model =
							row.model === null
								? undefined
								: `(${[row.model.model, row.model.thinking === "off" ? undefined : `thinking ${row.model.thinking}`].filter(Boolean).join(" · ")})`;
						const detail = activity(row, state);
						return (
							<div
								className={styles.item}
								data-live-subagent={row.name}
								data-state={state}
								key={row.conversation}
							>
								<button
									aria-label={t("open", row.name)}
									className={styles.row}
									onClick={() => open(row.conversation)}
									title={row.name}
									type="button"
								>
									<span className={styles.branch}>{last ? "└─" : "├─"} </span>
									<span className={styles.mark} data-tone={state}>
										{marker(state, frame, index)}
									</span>{" "}
									<span className={styles.name}>{row.name}</span>
									{row.forked ? (
										<CallSplitIcon className={styles.fork}>
											<title>{t("forked")}</title>
										</CallSplitIcon>
									) : null}
									{model ? <span className={styles.model}> {model}</span> : null}
									{stats.length > 0 ? <span className={styles.stats}> · {stats.join(" · ")}</span> : null}
								</button>
								{archiver ? (
									<button
										aria-label={t("archive", row.name)}
										className={styles.archive}
										disabled={action.pending}
										onClick={() =>
											void action.run((ctx) =>
												archiver.archiveAgent({ conversation: row.conversation, archived: true }, ctx),
											)
										}
										title={t("archive", row.name)}
										type="button"
									>
										<ArchiveIcon />
									</button>
								) : null}
								<div className={styles.detail} data-tone={state}>
									<span className={styles.branch}>{last ? "      ⎿  " : "│     ⎿  "}</span>
									<span className={styles.activity}>{detail}</span>
								</div>
							</div>
						);
					})}
				</div>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
