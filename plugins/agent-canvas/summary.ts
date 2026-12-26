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

/** What a node knows of its transcript digest: loading, ready, or quietly absent. */
export type NodeDigest = {
	readonly version: string;
	readonly status: "loading" | "ready" | "hidden";
	readonly summary?: ConversationSummary;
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

/** Markdown-ish prose lines from text, without fences, code samples, bullets or links. */
function proseLines(text: string): string[] {
	return text
		.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, "\n")
		.split(/\r?\n/)
		.map((raw) =>
			raw
				.trim()
				.replace(/^(?:#+|[-*+]\s+|\d+[.)、]\s+)/, "")
				.replace(/!?\[([^\]\n]+)\]\([^()\n]*\)/g, "$1")
				.replace(/[`*_~]/g, "")
				.replace(/\s+/g, " ")
				.trim(),
		)
		.filter((line) => line !== "");
}

function briefClip(text: string, max: number): string | undefined {
	const flat = text.replace(/\s+/g, " ").trim();
	if (flat === "") return undefined;
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const taskBoilerplate =
	/^(?:在本机完成|中文报告|先读|先阅读|不要|不得|不操作|不修改|不热应用|不安装|主代理|只修改|验证(?:\s|\b)|注意时间|尽量|优先|使用本地依赖|本地依赖|离线|开发模板|Node=|Pi runtime|运行时路径|实际\s|依赖\s|版本\s|npm\b|pnpm\b|npx\b|node\b|tsc\b|biome\b|plugin\s+check\b|https?:\/\/|~?\/|其余细节|具体细节|详细要求|输出格式|要求如下|独立插件可复制)/i;

/** The task as a short headline: the first concrete clause, not boilerplate constraints or setup notes. */
export function taskDigest(text: string): string | undefined {
	for (const line of proseLines(text)) {
		for (const raw of line.split(/[。！？!?；;，,]/)) {
			const clause = raw.trim();
			if (clause === "") continue;
			if (taskBoilerplate.test(clause)) continue;
			if (/^(?:npm|pnpm|npx|node|tsc|biome|pi-roam|\.\/|git|cd |echo |\$\()/i.test(clause)) continue;
			if (/^\d+(?:\.\d+)*/.test(clause) || /^[\d.\s()]+$/.test(clause)) continue;
			if (/^[\w./-]+\.(?:json|ts|tsx|js|mjs|md|css)$/i.test(clause)) continue;
			if (/(?:package\.json|package-lock|tsconfig|biome|npm install|--ignore-scripts|本地依赖)/i.test(clause))
				continue;
			let result = clause
				.replace(/https?:\/\/\S+/g, " ")
				.replace(/^(?:(?:请|请你|帮我|帮忙|麻烦)\s*)+/, "")
				.replace(/^(?:(?:你的)?(?:任务|目标|职责|要求)|task|goal|objective)\s*[:：]\s*/i, "")
				.replace(/[`'"]/g, "")
				.replace(/[：:]\s*先读\s*$/i, "")
				.replace(/\s+/g, " ")
				.trim();
			if (result.length < 2) continue;
			const action = result.match(
				/^(独立开发|开发|实现|修复|完善|重构|新增|编写|创建|迁移|分析|调研|审计|检查|优化|设计|测试|验证|排查|更新)\s+(.+)$/,
			);
			if (action !== null) {
				let subject = (action[2] ?? "").split(/\s+/)[0]?.trim() ?? "";
				if (subject === "") continue;
				if (/^(?:~\/|\/)[\w./-]+$/.test(subject)) subject = subject.split("/").filter(Boolean).at(-1) ?? subject;
				result = `${action[1] ?? "任务"} ${subject}`;
			}
			const clipped = briefClip(result, 54);
			if (clipped !== undefined) return clipped;
		}
	}
	return undefined;
}

/** The latest reply as one or two short lines of public prose, skipping planning chatter lines. */
export function replyDigest(text: string): string | undefined {
	const lines = proseLines(text);
	for (const line of lines) {
		if (/^(?:I (?:need|should|will)|Let me|我(?:先|将|需要|打算|计划))/i.test(line) && lines.length > 1) continue;
		const sentence = line.split(/[。！？!?]/)[0]?.trim() ?? line;
		const key = briefClip(sentence === "" ? line : sentence, 88);
		if (key !== undefined) return key;
	}
	return undefined;
}
