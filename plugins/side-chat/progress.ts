import { AssistantEntry, ToolResultEntry } from "@earendil-works/pi-roam/v1";
import type { EntryRecord, LiveState } from "@earendil-works/pi-roam/v1/worker";

// Never spread a message, tool slot or failure into the prompt. Only expose ordinary assistant
// text, status, and bounded tool names. No reasoning, inputs, outputs, diagnostics or task IDs.
function tool(name: string) {
	return /^[a-zA-Z][a-zA-Z0-9._:-]{0,63}$/.test(name) ? name : "tool";
}
function excerpt(text: string) {
	const s = text.trim();
	if (s.length <= 480) return s;
	return `…${Array.from(s.slice(-482)).slice(-480).join("")}`;
}
export function progress(state: Readonly<LiveState> | undefined, activeAgents: number) {
	const run = state?.run;
	const phase = !run
		? state?.runFailure?.reason === "aborted"
			? "stopped"
			: state?.runFailure
				? "failed"
				: "idle"
		: run.afterRun
			? "finishing"
			: state.compactions?.some((c) => c.blocking)
				? "compacting"
				: state.generation?.retry
					? "retrying"
					: state.tools?.some((t) => t.status === "running")
						? "tools"
						: state.tools?.some((t) => t.status === "waiting" || t.status === "sleeping")
							? "waiting"
							: state.generation
								? "generating"
								: "working";
	const status = { phase, rounds: run?.turns, activeSubagents: activeAgents || undefined };
	const active: { name: string; status: string }[] = [];
	const recent: { name: string; status: string }[] = [];
	const notes: string[] = [];
	let draft = "";
	if (run) {
		for (const slots of [state.tools, state.nestedTools]) {
			for (const slot of slots ?? []) {
				if (active.length === 8) break;
				if (slot.status === "done") continue;
				active.push({ name: tool(slot.name), status: slot.status });
			}
		}
		const message = state.generation?.message;
		if (message?.role === "assistant" && !state.generation?.retry) {
			for (const part of message.content)
				if (part.type === "text" && typeof part.text === "string") draft = excerpt(draft + part.text.slice(-500));
		}
	}
	let inRun = !!run;
	return {
		observe(entry: EntryRecord) {
			if (!inRun || !run) return;
			if ((run.first !== undefined && entry.id < run.first) || entry.head !== undefined) {
				inRun = false;
				return;
			}
			const msg = entry.model?.length === 1 ? entry.model[0] : undefined;
			if (!msg) return;
			if (
				ToolResultEntry.is(entry) &&
				msg.role === "toolResult" &&
				typeof msg.toolName === "string" &&
				recent.length < 6
			) {
				recent.push({ name: tool(msg.toolName), status: msg.isError ? "error" : "returned" });
			}
			if (!AssistantEntry.is(entry) || msg.role !== "assistant") return;
			const hasCall = msg.content.some((p) => p.type === "toolCall");
			if (msg.stopReason === "stop" && !hasCall) {
				inRun = false;
				return;
			}
			if (!hasCall || msg.stopReason !== "toolUse" || notes.length >= 2) return;
			const note = excerpt(msg.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n"));
			if (note) notes.push(note);
		},
		describe() {
			return {
				...status,
				tools: active.length ? active : undefined,
				recentTools: recent.length ? [...recent].reverse() : undefined,
				updates: notes.length ? [...notes].reverse() : undefined,
				unfinishedText: draft || undefined,
			};
		},
	};
}
export type Progress = ReturnType<ReturnType<typeof progress>["describe"]>;
