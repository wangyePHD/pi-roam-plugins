// A bounded summary of a subagent's transcript, read only when its inspector is open: the first task input, the newest
// visible assistant text, and the newest visible tool call with its result status. It reads official Durable entry
// records returned by `AgentConversation.entries`; hidden thinking parts are never read. Missing or malformed entries
// simply leave a field out.

import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { type ChatData, ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";

const TEXT_MAX = 480;
const ASSISTANT = "pi.assistant";
const TOOL_RESULT = "pi.tool-result";
const USER = "pi.user";

export type ToolStatus = "done" | "failed" | "running" | "unknown";

export type ConversationSummary = {
	readonly task?: string;
	readonly reply?: string;
	readonly tool?: { readonly name: string; readonly status: ToolStatus };
};

type Part = {
	readonly type?: unknown;
	readonly text?: unknown;
	readonly id?: unknown;
	readonly name?: unknown;
	readonly toolCallId?: unknown;
	readonly isError?: unknown;
};

function partsOf(value: unknown): readonly Part[] | undefined {
	return Array.isArray(value) ? (value as readonly Part[]) : undefined;
}

function textOfContent(value: unknown): string {
	if (typeof value === "string") return value;
	const parts = partsOf(value);
	if (parts === undefined) return "";
	return parts
		.filter((part) => part.type === "text" && typeof part.text === "string")
		.map((part) => part.text as string)
		.join("\n\n");
}

function clip(text: string): string | undefined {
	const flat = text.replace(/\s+/g, " ").trim();
	if (flat === "") return undefined;
	return flat.length > TEXT_MAX ? `${flat.slice(0, TEXT_MAX - 1)}…` : flat;
}

function messageOf(
	entry: EntryRecord,
): { content?: unknown; role?: unknown; model?: unknown; toolCallId?: unknown; isError?: unknown } | undefined {
	const message = entry.model?.[0];
	return message as
		| { content?: unknown; role?: unknown; model?: unknown; toolCallId?: unknown; isError?: unknown }
		| undefined;
}

function taskFrom(items: readonly EntryRecord[]): string | undefined {
	for (const entry of items) {
		if (ChatEntry.is(entry)) {
			const said = (entry.data as ChatData).said;
			if (typeof said === "string") return clip(said);
		}
		if (inputAuthor(entry) !== undefined) {
			const content = messageOf(entry)?.content;
			const parts = partsOf(content);
			const text = parts === undefined ? content : textOfContent(saidParts(parts, entry));
			const clipped = typeof text === "string" ? clip(text) : undefined;
			if (clipped !== undefined) return clipped;
		}
		if (entry.kind === USER) {
			const clipped = clip(textOfContent(messageOf(entry)?.content));
			if (clipped !== undefined) return clipped;
		}
	}
	return undefined;
}

function assistantOf(entry: EntryRecord): { text?: string; calls: { id?: string; name: string }[] } | undefined {
	if (entry.kind !== ASSISTANT) return undefined;
	const message = messageOf(entry);
	const parts = partsOf(message?.content);
	if (parts === undefined) return undefined;
	const text = clip(textOfContent(parts));
	const calls: { id?: string; name: string }[] = [];
	for (const part of parts) {
		if (part.type === "toolCall" && typeof part.name === "string" && part.name.trim() !== "") {
			calls.push({ id: typeof part.id === "string" ? part.id : undefined, name: part.name });
		}
	}
	return { text, calls };
}

/** Summarize the first page (ascending) and the recent page (descending) of one conversation's entries. */
export function summarizeEntries(
	first: readonly EntryRecord[],
	recent: readonly EntryRecord[],
	running: boolean,
): ConversationSummary {
	const results = new Map<string, ToolStatus>();
	for (const entry of recent) {
		if (entry.kind !== TOOL_RESULT) continue;
		const message = messageOf(entry);
		if (typeof message?.toolCallId !== "string") continue;
		results.set(message.toolCallId, message.isError === true ? "failed" : "done");
	}
	let reply: string | undefined;
	let tool: ConversationSummary["tool"];
	for (const entry of recent) {
		const assistant = assistantOf(entry);
		if (assistant === undefined) continue;
		if (reply === undefined && assistant.text !== undefined) reply = assistant.text;
		if (tool === undefined && assistant.calls.length > 0) {
			const call = assistant.calls.at(-1);
			if (call !== undefined) {
				const status = call.id === undefined ? undefined : results.get(call.id);
				tool = {
					name: call.name,
					status: status ?? (running ? "running" : "unknown"),
				};
			}
		}
		if (reply !== undefined && tool !== undefined) break;
	}
	const task = taskFrom(first);
	return {
		...(task === undefined ? {} : { task }),
		...(reply === undefined ? {} : { reply }),
		...(tool === undefined ? {} : { tool }),
	};
}

export function summaryEmpty(summary: ConversationSummary): boolean {
	return summary.task === undefined && summary.reply === undefined && summary.tool === undefined;
}
