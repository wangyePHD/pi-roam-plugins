import { INPUT_ENTRY, inputAuthor, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { DirectoryMention } from "./roster.ts";

export type Snapshot = { entries: readonly EntryRecord[]; before?: number; docs?: Record<string, unknown> };
export function snapshot(view: unknown): Snapshot | undefined {
	const v = view as Snapshot | null;
	return v && Array.isArray(v.entries) ? v : undefined;
}
export function tail(view: Snapshot) {
	return Number(view.entries.at(-1)?.id ?? 0);
}
function final(e: EntryRecord) {
	const msg = e.model?.[0];
	if (e.kind !== "pi.assistant" || msg?.role !== "assistant" || msg.stopReason !== "stop") return "";
	return msg.content
		.flatMap((p) => (p.type === "text" ? [p.text] : []))
		.join("")
		.trim();
}
export function latest(v: Snapshot) {
	for (let i = v.entries.length - 1; i >= 0; i--) {
		const text = final(v.entries[i]);
		if (text) return text;
	}
	return "";
}
// submit does not expose its request id in the transcript. Never assume the
// last assistant message belongs to a job. Require a unique new input by the
// same person with identical text, and stop at the next input or reset.
export function observe(view: Snapshot, baseline: number, person: string, body: string, ticket?: string) {
	if (view.before !== undefined && view.before > baseline)
		return { label: "已超出最近窗口，打开会话动态核对", text: "" };
	let matched = 0,
		active = false,
		text = "",
		tool = "",
		interrupted = false;
	for (const entry of view.entries) {
		if (Number(entry.id) <= baseline) continue;
		const author = inputAuthor(entry);
		if (author || entry.kind === "pi.reset" || entry.kind === "pi.user") {
			if (active && !text) interrupted = true;
			active = false;
			const msg = entry.model?.[0];
			const mentions = inputMentions(entry);
			const own =
				ticket !== undefined &&
				mentions.length === 1 &&
				mentions[0].type === DirectoryMention.name &&
				(mentions[0].subject as { ticket?: string } | null)?.ticket === ticket;
			if (
				entry.kind === INPUT_ENTRY &&
				(ticket !== undefined ? own : mentions.length === 0) &&
				author?.kind === "person" &&
				author.person === person &&
				msg?.role === "user" &&
				Array.isArray(msg.content)
			) {
				const said = saidParts(msg.content, entry)
					.flatMap((p) => (p.type === "text" ? [p.text] : []))
					.join("");
				if (
					own
						? said === `${body} @${mentions[0].label}` || said === `${body}\n@${mentions[0].label}`
						: said === body
				) {
					matched++;
					active = true;
				}
			}
			continue;
		}
		if (!active) continue;
		const answer = final(entry);
		if (answer) {
			text = answer;
			active = false;
			continue;
		}
		const message = entry.model?.[0];
		if (entry.kind === "pi.assistant" && message?.role === "assistant") {
			for (const part of message.content) if (part.type === "toolCall") tool = part.name;
		}
	}
	if (matched > 1 || interrupted) return { label: "对话交错，展开会话动态核对", text: "" };
	if (text) return { label: "已回复", text };
	if (matched) return { label: tool ? `工具 · ${tool}` : "已进入对话", text: "" };
	return {
		label: view.before !== undefined && view.before > baseline ? "超出最近窗口，请核对会话" : "等待回复或尚未匹配",
		text: "",
	};
}
