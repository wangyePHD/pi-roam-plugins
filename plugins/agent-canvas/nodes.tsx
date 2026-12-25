import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { RunState } from "@earendil-works/pi-roam/v1/sessions";
import { CallSplitIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { memo } from "react";
import styles from "./canvas.module.css";
import { messages } from "./messages.ts";
import { ModelMark } from "./model-mark.tsx";

export type AgentNodeData = {
	readonly id: string;
	readonly kind: "main" | "subagent";
	readonly name: string;
	readonly model: ModelChoice | null;
	/** The model's shown words (the provider catalog's name, else its id); absent hides the model line. */
	readonly modelWords?: string;
	/** The model in full for the tooltip (provider and id); absent hides it. */
	readonly modelDetail?: string;
	readonly run?: RunState;
	readonly lastActivityAt: number;
	readonly forked: boolean;
	/** Where this conversation works, in full, for the tooltip. */
	readonly location?: string;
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

/** Only `step.tools.names` and the text of a failure or stop become detail; nothing is inferred from other fields. */
export function statusDetail(run: RunState | undefined): string | undefined {
	if (run === undefined) return undefined;
	if (run.kind === "busy" && run.work?.step.kind === "tools") {
		const names = run.work.step.names.filter((name) => name.trim() !== "");
		return names.length === 0 ? undefined : names.join(", ");
	}
	if (run.kind === "failed") return run.reason.trim() === "" ? undefined : run.reason;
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

export const AgentNode = memo(function AgentNode({
	node,
	x,
	y,
	now,
	selected,
	hovered,
	stacked,
	onHover,
	onActivate,
}: {
	readonly node: AgentNodeData;
	readonly x: number;
	readonly y: number;
	/** The canvas's one clock, passed only to busy nodes (0 to every idle node, so a tick never renders it). */
	readonly now: number;
	readonly selected: boolean;
	readonly hovered: boolean;
	readonly stacked: boolean;
	readonly onHover: (id: string | null) => void;
	readonly onActivate: (node: AgentNodeData) => void;
}) {
	const { t } = useMessages(messages);
	const status = statusKey(node.run, node.lastActivityAt);
	const label = t(STATUS_MESSAGE[status]);
	const detail = statusDetail(node.run);
	const elapsed =
		node.run?.kind === "busy" && node.run.work !== undefined && now > 0
			? formatElapsed(now - node.run.work.startedAt)
			: undefined;
	const known = status !== "unknown";
	const lines: string[] = [node.kind === "main" ? t("main") : node.name];
	if (node.modelDetail !== undefined) lines.push(`${t("model")}: ${node.modelDetail}`);
	if (node.location !== undefined) lines.push(`${t("location")}: ${node.location}`);
	if (node.run?.kind === "failed") {
		if (node.run.reason.trim() !== "") lines.push(`${t("reason")}: ${node.run.reason}`);
		if (node.run.detail !== undefined && node.run.detail.trim() !== "") {
			lines.push(`${t("detail")}: ${node.run.detail}`);
		}
	} else if (node.run?.kind === "stopped" && node.run.reason !== undefined && node.run.reason.trim() !== "") {
		lines.push(`${t("reason")}: ${node.run.reason}`);
	}
	if (node.run?.kind === "busy" && node.run.work !== undefined && node.run.work.rounds > 0) {
		lines.push(t("rounds", node.run.work.rounds));
	}
	if (node.forked) lines.push(t("forked"));
	const tooltip = lines.join("\n");
	const style = stacked ? undefined : { transform: `translate3d(${x}px, ${y}px, 0)` };
	return (
		<button
			aria-label={`${node.kind === "main" ? t("main") : node.name}${known ? ` · ${label}` : ""}${
				node.kind === "subagent" ? ` · ${t("hint")}` : ""
			}`}
			aria-pressed={selected}
			className={styles.node}
			data-agent-kind={node.kind}
			data-agent-node={node.id}
			data-hovered={hovered || undefined}
			data-run-kind={node.run?.kind}
			data-selected={selected || undefined}
			data-stacked={stacked || undefined}
			data-status={status}
			onBlur={() => onHover(null)}
			onClick={() => onActivate(node)}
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
						<span className={styles.nodeName}>{node.kind === "main" ? t("main") : node.name}</span>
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
					{node.modelWords !== undefined ? <span className={styles.modelWords}>{node.modelWords}</span> : null}
				</span>
			</span>
			{known ? (
				<span className={styles.statusLine}>
					<span aria-hidden="true" className={styles.statusDot} data-status={status} />
					<span className={styles.statusText} data-agent-status-label>
						{label}
					</span>
					{elapsed !== undefined ? (
						<span className={styles.elapsed} data-agent-elapsed>
							{elapsed}
						</span>
					) : null}
				</span>
			) : null}
			{detail !== undefined ? (
				<span className={styles.detail} data-agent-detail data-status={status} title={detail}>
					{detail}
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
