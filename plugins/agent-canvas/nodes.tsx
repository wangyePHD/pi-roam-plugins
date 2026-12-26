import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { RunState } from "@earendil-works/pi-roam/v1/sessions";
import { CallSplitIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { memo, useEffect, useRef } from "react";
import styles from "./canvas.module.css";
import { messages } from "./messages.ts";
import { ModelMark } from "./model-mark.tsx";
import { type NodeDigest, replyDigest, taskDigest } from "./summary.ts";

export type AgentNodeData = {
	readonly id: string;
	readonly kind: "main" | "subagent";
	readonly name: string;
	readonly model: ModelChoice | null;
	/** The model's shown words (the provider catalog's name, else its id); absent hides the model line. */
	readonly modelWords?: string;
	readonly modelId?: string;
	readonly providerId?: string;
	/** The provider's own name where the catalog offers it; else the provider id. */
	readonly provider?: string;
	readonly thinking?: ModelChoice["thinking"];
	readonly run?: RunState;
	readonly lastActivityAt: number;
	readonly forked: boolean;
	/** Where this conversation works, in full, for the tooltip and details. */
	readonly location?: string;
	readonly machine?: string;
	readonly folder?: string;
	/** Where it differs from the main agent, for the node itself (absent when the same). */
	readonly locationDiff?: string;
};

export type StatusKey =
	| "thinking"
	| "tools"
	| "compacting"
	| "working"
	| "failed"
	| "stopped"
	| "completed"
	| "idle"
	| "unknown";

export const THINKING_MESSAGE = {
	off: "thinkingOff",
	minimal: "thinkingMinimal",
	low: "thinkingLow",
	medium: "thinkingMedium",
	high: "thinkingHigh",
	xhigh: "thinkingXHigh",
	max: "thinkingMax",
} as const;

export const RUN_STATUS_MESSAGE = {
	busy: "runBusy",
	failed: "failedState",
	stopped: "stopped",
} as const;

export const STEP_MESSAGE = {
	thinking: "thinking",
	tools: "tools",
	compacting: "compacting",
	working: "workingStep",
} as const;

/** The state a node's status line shows, strictly from A's run and step (`busy` without a step is working). */
export function statusKey(run: RunState | undefined, lastActivityAt: number): StatusKey {
	if (run === undefined) return "unknown";
	switch (run.kind) {
		case "busy": {
			const step = run.work?.step.kind;
			return step === "thinking" || step === "tools" || step === "compacting" || step === "working"
				? step
				: "working";
		}
		case "failed":
			return "failed";
		case "stopped":
			return "stopped";
		case "idle":
			return lastActivityAt > 0 ? "completed" : "idle";
	}
}

/** A run duration as the canvas writes it: 12s, 4m 38s, 1h 2m. */
export function formatElapsed(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) {
		const rest = seconds % 60;
		return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
	}
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** A local clock time for an epoch millisecond value; today just the time, another day with its month and day. */
export function formatClock(at: number, seconds = false): string | undefined {
	if (!Number.isFinite(at) || at <= 0) return undefined;
	const date = new Date(at);
	const today = new Date();
	const sameDay =
		date.getFullYear() === today.getFullYear() &&
		date.getMonth() === today.getMonth() &&
		date.getDate() === today.getDate();
	const time = date.toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
		...(seconds ? { second: "2-digit" } : {}),
	});
	return sameDay ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
}

export type RelativeTime =
	| { readonly kind: "justNow" }
	| { readonly kind: "seconds" | "minutes" | "hours" | "days"; readonly n: number };

/** How long ago `at` was, relative to `now`, only for a live clock (`now > 0` and a real time). */
export function relativeOf(now: number, at: number): RelativeTime | undefined {
	if (!Number.isFinite(now) || !Number.isFinite(at) || now <= 0 || at <= 0) return undefined;
	const diff = Math.max(0, now - at);
	if (diff < 5000) return { kind: "justNow" };
	const seconds = Math.floor(diff / 1000);
	if (seconds < 60) return { kind: "seconds", n: seconds };
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return { kind: "minutes", n: minutes };
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return { kind: "hours", n: hours };
	return { kind: "days", n: Math.floor(hours / 24) };
}

/** Only `step.tools.names` and the text of a failure or stop become detail; nothing is inferred from other fields. */
export function statusDetail(run: RunState | undefined): string | undefined {
	if (run === undefined) return undefined;
	if (run.kind === "busy" && run.work?.step.kind === "tools") {
		const names = run.work.step.names.filter((name) => name.trim() !== "");
		return names.length === 0 ? undefined : names.join(", ");
	}
	if (run.kind === "failed") {
		const reason = run.reason.trim();
		const detail = run.detail?.trim();
		if (reason !== "" && detail !== undefined && detail !== "") return `${reason} — ${detail}`;
		return reason !== "" ? reason : detail;
	}
	if (run.kind === "stopped") return run.reason !== undefined && run.reason.trim() !== "" ? run.reason : undefined;
	return undefined;
}

const STATUS_MESSAGE = {
	thinking: "thinking",
	tools: "tools",
	compacting: "compacting",
	working: "working",
	failed: "failedState",
	stopped: "stopped",
	completed: "completed",
	idle: "idle",
	unknown: "starting",
} as const;

/** A slider-like ticker: a changed label slides up through a one-line window, as in Agent Room's progress line. */
const ActivityTicker = memo(function ActivityTicker({ label }: { readonly label: string }) {
	const last = useRef(label);
	const previous = last.current;
	useEffect(() => {
		last.current = label;
	}, [label]);
	return (
		<span aria-atomic="true" aria-live="polite" className={styles.tickerWindow} title={label}>
			<span className={styles.tickerReel} key={label}>
				{previous !== label ? <span aria-hidden="true">{previous}</span> : null}
				<span>{label}</span>
			</span>
		</span>
	);
});

export const AgentNode = memo(function AgentNode({
	node,
	x,
	y,
	now,
	selected,
	hovered,
	stacked,
	digest,
	onHover,
	onActivate,
	onOpenConversation,
}: {
	readonly node: AgentNodeData;
	readonly x: number;
	readonly y: number;
	/** The canvas's one clock, passed only to busy nodes (0 to every idle node, so a tick never renders it). */
	readonly now: number;
	readonly selected: boolean;
	readonly hovered: boolean;
	readonly stacked: boolean;
	readonly digest?: NodeDigest;
	readonly onHover: (id: string | null) => void;
	readonly onActivate: (node: AgentNodeData) => void;
	readonly onOpenConversation: (node: AgentNodeData) => void;
}) {
	const { t } = useMessages(messages);
	const status = statusKey(node.run, node.lastActivityAt);
	const known = status !== "unknown";
	const busy = node.run?.kind === "busy";
	const label = t(STATUS_MESSAGE[status]);
	const detail = statusDetail(node.run);
	const thinkingLabel = node.thinking === undefined ? undefined : t(THINKING_MESSAGE[node.thinking]);
	const modelLine = [node.modelWords ?? node.modelId, thinkingLabel].filter((part) => part !== undefined).join(" · ");
	const work = busy ? node.run?.work : undefined;
	const elapsed = busy && work !== undefined && now > 0 ? formatElapsed(now - work.startedAt) : undefined;
	const relative = busy && now > 0 ? relativeOf(now, node.lastActivityAt) : undefined;
	const relativeText =
		relative === undefined
			? undefined
			: relative.kind === "justNow"
				? t("justNow")
				: relative.kind === "seconds"
					? t("secondsAgo", relative.n)
					: relative.kind === "minutes"
						? t("minutesAgo", relative.n)
						: relative.kind === "hours"
							? t("hoursAgo", relative.n)
							: t("daysAgo", relative.n);
	const lastActivityLabel =
		node.lastActivityAt > 0
			? relativeText !== undefined
				? relativeText
				: formatClock(node.lastActivityAt)
			: undefined;
	const startedLabel = work === undefined ? undefined : formatClock(work.startedAt);
	const metaParts: string[] = [];
	if (work !== undefined && work.rounds > 0) metaParts.push(t("rounds", work.rounds));
	if (startedLabel !== undefined) metaParts.push(t("startedAt", startedLabel));
	if (lastActivityLabel !== undefined) metaParts.push(t("lastActive", lastActivityLabel));
	const meta = metaParts.join(" · ");

	const summary = digest?.status === "ready" ? digest.summary : undefined;
	const taskTitle = summary?.task === undefined ? undefined : taskDigest(summary.task);
	const reply = summary?.reply === undefined ? undefined : replyDigest(summary.reply);
	const loadingDigest = digest?.status === "loading";
	const activityLabel = !busy
		? label
		: work === undefined
			? t("workingStep")
			: work.step.kind === "tools"
				? detail === undefined
					? t("tools")
					: `${t("tools")} · ${detail}`
				: t(STEP_MESSAGE[work.step.kind]);
	const nodeName = node.kind === "main" ? t("main") : node.name;

	const lines: string[] = [nodeName];
	if (modelLine !== "") {
		const ids =
			node.modelId === undefined
				? ""
				: ` [${node.providerId === undefined ? "" : `${node.providerId}/`}${node.modelId}]`;
		lines.push(`${t("model")}: ${modelLine}${ids}`);
	}
	if (node.provider !== undefined) lines.push(`${t("provider")}: ${node.provider}`);
	if (known) lines.push(`${t("statusLabel")}: ${label}${elapsed === undefined ? "" : ` · ${elapsed}`}`);
	if (busy && detail !== undefined) lines.push(`${t("currentTools")}: ${detail}`);
	if (taskTitle !== undefined) lines.push(`${t("summaryTask")}: ${summary?.task ?? taskTitle}`);
	if (reply !== undefined) lines.push(`${t("summaryReply")}: ${summary?.reply ?? reply}`);
	if (summary?.tool !== undefined) {
		lines.push(`${t("summaryTool")}: ${summary.tool.name} · ${t(TOOL_STATUS_MESSAGE[summary.tool.status])}`);
	}
	if (work !== undefined && work.rounds > 0) lines.push(t("rounds", work.rounds));
	if (startedLabel !== undefined) lines.push(`${t("roundStarted")}: ${formatClock(work?.startedAt ?? 0, true)}`);
	if (node.lastActivityAt > 0) {
		const at = formatClock(node.lastActivityAt, true);
		if (at !== undefined) {
			lines.push(`${t("lastActivityLabel")}: ${at}${relativeText === undefined ? "" : ` (${relativeText})`}`);
		}
	}
	if (node.location !== undefined) lines.push(`${t("location")}: ${node.location}`);
	if (node.run?.kind === "failed") {
		if (node.run.reason.trim() !== "") lines.push(`${t("failureReason")}: ${node.run.reason}`);
		if (node.run.detail !== undefined && node.run.detail.trim() !== "") {
			lines.push(`${t("failureDetail")}: ${node.run.detail}`);
		}
	} else if (node.run?.kind === "stopped" && node.run.reason !== undefined && node.run.reason.trim() !== "") {
		lines.push(`${t("stopReason")}: ${node.run.reason}`);
	}
	if (node.forked) lines.push(`${t("forkedLabel")}: ${t("yes")}`);
	const tooltip = lines.join("\n");
	const style = stacked ? undefined : { transform: `translate3d(${x}px, ${y}px, 0)` };
	return (
		<button
			aria-label={`${nodeName}${known ? ` · ${label}` : ""}${
				thinkingLabel === undefined ? "" : ` · ${thinkingLabel}`
			}${node.kind === "subagent" ? ` · ${t("hint")}` : ""}`}
			aria-pressed={selected}
			className={styles.node}
			data-agent-kind={node.kind}
			data-agent-node={node.id}
			data-digest-state={digest?.status}
			data-hovered={hovered || undefined}
			data-run-kind={node.run?.kind}
			data-selected={selected || undefined}
			data-stacked={stacked || undefined}
			data-status={status}
			onBlur={() => onHover(null)}
			onClick={() => onActivate(node)}
			onDoubleClick={() => {
				if (node.kind === "subagent") onOpenConversation(node);
			}}
			onFocus={() => onHover(node.id)}
			onPointerEnter={() => onHover(node.id)}
			onPointerLeave={() => onHover(null)}
			style={style}
			title={tooltip}
			type="button"
		>
			<span className={styles.nodeHead}>
				<ModelMark model={node.model} />
				<span className={styles.titleBlock}>
					<span className={styles.nameRow}>
						<span className={styles.nodeName}>{nodeName}</span>
						{node.forked ? (
							<span
								aria-label={t("forked")}
								className={styles.fork}
								data-agent-fork=""
								role="img"
								title={t("forked")}
							>
								<CallSplitIcon />
							</span>
						) : null}
					</span>
					{modelLine !== "" ? <span className={styles.modelWords}>{modelLine}</span> : null}
				</span>
			</span>
			{loadingDigest ? (
				<span aria-hidden="true" className={styles.digestSkeleton} data-agent-digest="loading">
					<i />
					<i />
				</span>
			) : null}
			{taskTitle !== undefined ? (
				<span className={styles.taskTitle} data-agent-task="" title={summary?.task}>
					{taskTitle}
				</span>
			) : null}
			{known ? (
				busy ? (
					<span className={styles.activity} data-agent-activity={status}>
						<span className={styles.activityLine}>
							<span aria-hidden="true" className={styles.statusDot} data-status={status} />
							<ActivityTicker label={activityLabel} />
							{elapsed !== undefined ? (
								<span className={styles.elapsed} data-agent-elapsed>
									{elapsed}
								</span>
							) : null}
						</span>
						<span
							aria-label={`${nodeName} · ${activityLabel}`}
							aria-valuetext={activityLabel}
							className={styles.scanTrack}
							data-agent-scan=""
							role="progressbar"
						>
							<i />
						</span>
					</span>
				) : (
					<span className={styles.statusLine}>
						<span aria-hidden="true" className={styles.statusDot} data-status={status} />
						<span className={styles.statusText} data-agent-status-label>
							{label}
						</span>
					</span>
				)
			) : null}
			{!busy && detail !== undefined ? (
				<span className={styles.detail} data-agent-detail data-status={status} title={detail}>
					{detail}
				</span>
			) : null}
			{reply !== undefined ? (
				<span className={styles.digest} data-agent-reply="" title={summary?.reply}>
					{reply}
				</span>
			) : null}
			{meta !== "" ? (
				<span className={styles.meta} data-agent-meta="" title={meta}>
					{meta}
				</span>
			) : null}
			{node.locationDiff !== undefined ? (
				<span className={styles.location} data-agent-location="" title={node.location}>
					{node.locationDiff}
				</span>
			) : null}
		</button>
	);
});

const TOOL_STATUS_MESSAGE = {
	done: "toolDone",
	failed: "toolFailed",
	running: "toolRunning",
	unknown: "toolUnknown",
} as const;
