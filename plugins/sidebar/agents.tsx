import { bool, NO_TIME, type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ROOT_MAIN, type SessionSummary, type SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { ChevronRightIcon, plugin, SheetFrame, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, useState } from "react";
import styles from "./agents.module.css";
import { messages } from "./messages.ts";
import { ModelLogo } from "./model-logo.tsx";
import { Elapsed } from "./runtime-clock.tsx";
import type { Session } from "./threads-data.ts";

const expanded = plugin("tswy.sidebar").pageSlot<boolean>("expanded-agents", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
const empty: readonly SubagentRow[] = [];
// This is the server's agent registry, not an AgentConversation worker hold.
export function useAgentTree(row: Session) {
	const session = sessionOf(row.row);
	const [open, setOpen] = usePageSlot(expanded, row.row);
	const agent = useSessionAgent(session, ["subagents", "settings", "model", "main"]);
	const data = agent.kind === "ready" ? agent.held.data : undefined;
	const main = data?.main ?? (row.summary as SessionSummary | null)?.main ?? ROOT_MAIN;
	const selected = data?.settings.rows.find((r) => r.conversation === main)?.model;
	return {
		session,
		open,
		setOpen,
		children: data?.subagents.rows ?? empty,
		model: selected === undefined ? data?.model : selected,
	};
}
export const MainClock = memo(function MainClock({ row }: { row: RailRow }) {
	const agent = useSessionAgent(sessionOf(row.workspace), ["main", "conversations"]);
	if (agent.kind !== "ready") return null;
	const { main, conversations } = agent.held.data;
	const run = conversations.rows.find((c) => c.conversation === (main ?? ROOT_MAIN))?.run;
	return run?.kind === "busy" && run.work?.startedAt ? (
		<span className={styles.elapsed}>
			<Elapsed start={run.work.startedAt} />
		</span>
	) : null;
});
export function SessionLogo({
	model,
	id,
	title,
	small = false,
}: {
	model: ModelChoice | null | undefined;
	id: string;
	title: string;
	small?: boolean;
}) {
	return (
		<ModelLogo
			model={model?.model}
			provider={model?.provider}
			name={model?.model}
			id={id}
			title={title}
			small={small}
		/>
	);
}
type Tree = ReturnType<typeof useAgentTree>;
export function TreeToggle({ tree }: { tree: Tree }) {
	const { t } = useMessages(messages);
	if (tree.children.length === 0) return null;
	return (
		<button
			data-agent-fold=""
			className={styles.fold}
			type="button"
			aria-expanded={tree.open}
			title={t("subagents")}
			aria-label={`${t("subagents")} · ${tree.children.length}`}
			onClick={() => tree.setOpen(!tree.open)}
		>
			<ChevronRightIcon />
			{tree.children.length}
		</button>
	);
}
export function Children({ tree, waiting }: { tree: Tree; waiting: ReadonlySet<string> }) {
	if (!tree.open || !tree.children.length) return null;
	return <AgentList session={tree.session} rows={tree.children} waiting={waiting} />;
}
export function AgentList({
	session,
	rows,
	waiting,
}: {
	session: SessionId;
	rows: readonly SubagentRow[];
	waiting: ReadonlySet<string>;
}) {
	const { t } = useMessages(messages);
	const [detail, setDetail] = useState<SubagentRow>();
	return (
		<div className={styles.tree} data-session-agents={session}>
			{rows.map((child) => {
				const run = child.run;
				const state = waiting.has(`${session}:${child.conversation}`)
					? "asking"
					: run.kind === "busy"
						? "working"
						: run.kind === "failed"
							? "runFailed"
							: run.kind === "stopped"
								? "stopped"
								: child.lastActivityAt === NO_TIME
									? "starting"
									: "completed";
				return (
					<button
						type="button"
						className={styles.child}
						key={child.conversation}
						data-subagent={child.conversation}
						data-run={state}
						title={run.kind === "failed" ? run.reason : child.name}
						onClick={() => setDetail(child)}
					>
						<SessionLogo small model={child.model} title={child.name} id={`${session}:${child.conversation}`} />
						<span className={styles.name}>{child.name}</span>
						<span className={styles.state}>{t(state)}</span>
						{state === "working" && run.kind === "busy" && run.work?.startedAt ? (
							<Elapsed start={run.work.startedAt} />
						) : null}
					</button>
				);
			})}
			{detail && <ChildDetail session={session} child={detail} close={() => setDetail(undefined)} />}
		</div>
	);
}
function ChildDetail({ session, child, close }: { session: SessionId; child: SubagentRow; close: () => void }) {
	const { open, sheet } = useDialog(close);
	if (!open) return null;
	return (
		<SheetFrame title={child.name} onClose={sheet.close}>
			<div className={styles.detail}>
				<Transcript session={session} conversation={child.conversation} />
			</div>
		</SheetFrame>
	);
}
