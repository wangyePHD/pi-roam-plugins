import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { CloseIcon, OpenInNewIcon, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./canvas.module.css";
import { messages } from "./messages.ts";
import { ModelMark } from "./model-mark.tsx";
import {
	type AgentNodeData,
	formatClock,
	formatElapsed,
	RUN_STATUS_MESSAGE,
	relativeOf,
	STEP_MESSAGE,
	THINKING_MESSAGE,
} from "./nodes.tsx";
import { type ConversationSummary, summarizeEntries, summaryEmpty } from "./summary.ts";

type Row = { readonly key: string; readonly label: string; readonly value: string; readonly wrap?: boolean };

const TOOL_STATUS_MESSAGE = {
	done: "toolDone",
	failed: "toolFailed",
	running: "toolRunning",
	unknown: "toolUnknown",
} as const;

/**
 * Reads a tiny bounded window of the selected subagent's transcript (first inputs, newest entries) once, through the
 * official `AgentConversation.entries` method, only while this inspector is mounted. Visible text and tool names only:
 * hidden thinking parts are never read. A refused, failed or empty read simply shows nothing.
 */
function TranscriptSummary({
	session,
	conversation,
	running,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly running: boolean;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgentConversation, { session, conversation }, []);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const runRef = useRef(action.run);
	runRef.current = action.run;
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const [state, setState] = useState<
		| { readonly kind: "loading" }
		| { readonly kind: "hidden" }
		| { readonly kind: "ready"; readonly summary: ConversationSummary }
	>({ kind: "loading" });
	useEffect(() => {
		if (reader === undefined) {
			setState({ kind: "hidden" });
			return;
		}
		let current = true;
		setState({ kind: "loading" });
		void runRef
			.current(async (ctx) => {
				const [first, recent] = await Promise.all([
					reader.entries({ order: "ascending", limit: 16 }, ctx),
					reader.entries({ order: "descending", limit: 32 }, ctx),
				]);
				return summarizeEntries(first.items as EntryRecord[], recent.items as EntryRecord[], running);
			})
			.then((answer) => {
				if (!current) return;
				if (answer.kind === "done" && answer.value !== undefined && !summaryEmpty(answer.value)) {
					setState({ kind: "ready", summary: answer.value });
				} else {
					setState({ kind: "hidden" });
				}
			})
			.catch(() => {
				if (current) setState({ kind: "hidden" });
			});
		return () => {
			current = false;
		};
	}, [reader, running]);

	if (state.kind === "hidden") return null;
	const rows: Row[] = [];
	if (state.kind === "ready") {
		const { summary } = state;
		if (summary.task !== undefined)
			rows.push({ key: "task", label: t("summaryTask"), value: summary.task, wrap: true });
		if (summary.reply !== undefined) {
			rows.push({ key: "reply", label: t("summaryReply"), value: summary.reply, wrap: true });
		}
		if (summary.tool !== undefined) {
			rows.push({
				key: "tool",
				label: t("summaryTool"),
				value: `${summary.tool.name} · ${t(TOOL_STATUS_MESSAGE[summary.tool.status])}`,
			});
		}
	}
	return (
		<section aria-label={t("summaryTitle")} className={styles.summary} data-agent-summary="">
			<h3 className={styles.sectionTitle}>{t("summaryTitle")}</h3>
			{state.kind === "loading" ? (
				<p className={styles.summaryLoading} data-agent-summary-loading="">
					{t("summaryLoading")}
				</p>
			) : (
				<dl className={styles.details}>
					{rows.map((row) => (
						<div className={styles.detailRow} data-detail={row.key} key={row.key}>
							<dt className={styles.detailLabel}>{row.label}</dt>
							<dd
								className={
									row.wrap === true ? `${styles.detailValue} ${styles.detailWrap}` : styles.detailValue
								}
								title={row.value}
							>
								{row.value}
							</dd>
						</div>
					))}
				</dl>
			)}
		</section>
	);
}

/**
 * The selected node's complete, read-only inspector. It sits beside or below the canvas (never over its controls),
 * closes with its button or Escape, and loads the transcript summary only for a subagent while mounted.
 */
export function Inspector({
	node,
	now,
	session,
	onClose,
	onOpenConversation,
}: {
	readonly node: AgentNodeData;
	readonly now: number;
	readonly session: SessionId;
	readonly onClose: () => void;
	readonly onOpenConversation: (node: AgentNodeData) => void;
}) {
	const { t } = useMessages(messages);
	const thinkingLabel = node.thinking === undefined ? undefined : t(THINKING_MESSAGE[node.thinking]);
	const relative = relativeOf(now, node.lastActivityAt);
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
	const rows: Row[] = [];
	rows.push({
		key: "type",
		label: t("typeLabel"),
		value: node.kind === "main" ? t("mainType") : t("subagentType"),
	});
	const modelName = node.modelWords ?? node.modelId;
	if (modelName !== undefined) rows.push({ key: "model", label: t("model"), value: modelName });
	const provider = node.provider ?? node.providerId;
	if (provider !== undefined) {
		rows.push({
			key: "provider",
			label: t("provider"),
			value:
				node.providerId !== undefined && node.providerId !== provider
					? `${provider} (${node.providerId})`
					: provider,
		});
	}
	if (thinkingLabel !== undefined) rows.push({ key: "reasoning", label: t("reasoning"), value: thinkingLabel });
	const run = node.run;
	if (run !== undefined) {
		const runStatus =
			run.kind === "idle" ? (node.lastActivityAt > 0 ? t("completed") : t("idle")) : t(RUN_STATUS_MESSAGE[run.kind]);
		rows.push({ key: "status", label: t("statusLabel"), value: runStatus });
		const work = run.kind === "busy" ? run.work : undefined;
		if (work !== undefined) {
			const step = work.step;
			rows.push({ key: "step", label: t("currentStep"), value: t(STEP_MESSAGE[step.kind]) });
			if (step.kind === "tools") {
				const names = step.names.filter((name) => name.trim() !== "");
				if (names.length > 0)
					rows.push({ key: "tools", label: t("currentTools"), value: names.join(", "), wrap: true });
			}
			const started = formatClock(work.startedAt, true);
			if (started !== undefined) rows.push({ key: "started", label: t("roundStarted"), value: started });
			if (now > 0) {
				rows.push({ key: "elapsed", label: t("elapsedLabel"), value: formatElapsed(now - work.startedAt) });
			}
			if (work.rounds > 0) rows.push({ key: "rounds", label: t("roundsLabel"), value: t("rounds", work.rounds) });
		}
	}
	if (node.lastActivityAt > 0) {
		const at = formatClock(node.lastActivityAt, true);
		if (at !== undefined) {
			rows.push({
				key: "lastActivity",
				label: t("lastActivityLabel"),
				value: relativeText === undefined ? at : `${at} (${relativeText})`,
			});
		}
	}
	if (node.machine !== undefined) rows.push({ key: "machine", label: t("machine"), value: node.machine });
	if (node.folder !== undefined) rows.push({ key: "folder", label: t("folder"), value: node.folder, wrap: true });
	if (run?.kind === "failed") {
		if (run.reason.trim() !== "") {
			rows.push({ key: "failureReason", label: t("failureReason"), value: run.reason, wrap: true });
		}
		if (run.detail !== undefined && run.detail.trim() !== "") {
			rows.push({ key: "failureDetail", label: t("failureDetail"), value: run.detail, wrap: true });
		}
	} else if (run?.kind === "stopped" && run.reason !== undefined && run.reason.trim() !== "") {
		rows.push({ key: "stopReason", label: t("stopReason"), value: run.reason, wrap: true });
	}
	if (node.kind === "subagent") {
		rows.push({ key: "forked", label: t("forkedLabel"), value: node.forked ? t("yes") : t("no") });
	}
	return (
		<aside
			aria-label={t("detailsTitle")}
			className={styles.inspector}
			data-agent-inspector=""
			data-agent-inspector-for={node.id}
		>
			<header className={styles.inspectorHead}>
				<ModelMark model={node.model} />
				<div className={styles.inspectorTitle}>
					<strong className={styles.inspectorName}>{node.kind === "main" ? t("main") : node.name}</strong>
					<span className={styles.inspectorKind}>{node.kind === "main" ? t("mainType") : t("subagentType")}</span>
				</div>
				<button
					aria-label={t("closeDetails")}
					className={styles.inspectorClose}
					data-agent-inspector-close=""
					onClick={onClose}
					title={t("closeDetails")}
					type="button"
				>
					<CloseIcon />
				</button>
			</header>
			<div className={styles.inspectorBody}>
				<dl className={styles.details}>
					{rows.map((row) => (
						<div className={styles.detailRow} data-detail={row.key} key={row.key}>
							<dt className={styles.detailLabel}>{row.label}</dt>
							<dd
								className={
									row.wrap === true ? `${styles.detailValue} ${styles.detailWrap}` : styles.detailValue
								}
								title={row.value}
							>
								{row.value}
							</dd>
						</div>
					))}
				</dl>
				{node.kind === "subagent" ? (
					<>
						<TranscriptSummary
							conversation={node.id as ConversationKey}
							running={node.run?.kind === "busy"}
							session={session}
						/>
						<button
							className={styles.openConversation}
							data-agent-open-conversation=""
							onClick={() => onOpenConversation(node)}
							type="button"
						>
							<OpenInNewIcon aria-hidden="true" />
							<span>{t("openConversation")}</span>
						</button>
					</>
				) : null}
			</div>
		</aside>
	);
}
