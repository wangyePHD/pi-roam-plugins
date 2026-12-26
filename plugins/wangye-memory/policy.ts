import type { Item, Quality } from "./types.ts";

const day = 86_400_000;
function category(i: Item) {
	if (/实验|消融|基准测试|跑分|\b(?:experiment|ablation|benchmark)s?\b/i.test(i.text)) return "实验";
	if (/临时|今天|今日|本周|暂时|当前状态|\b(?:temporary|today|this week)\b/i.test(i.text)) return "短期";
	return "普通";
}

function trust(m?: Quality) {
	if (m?.confirmed) return [1.2, "已确认"] as const;
	if (m?.origin === "manual" || m?.origin === "explicit") return [1.1, "用户指定"] as const;
	if (m?.origin === "local") return [0.9, "本地推断"] as const;
	return [1, "未标注"] as const;
}

// Four neutral votes keep individual ratings from dominating relevance.
function value(m?: Quality) {
	const votes = (n: number) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
	const yes = votes(m?.yes ?? 0),
		no = votes(m?.no ?? 0);
	return (yes - no) / (4 + yes + no);
}

export function quality(i: Item, meta?: Quality, now = Date.now()): number {
	if (meta?.replacedBy) return 0;
	const kind = category(i);
	const age = Math.max(0, (now - i.updated) / day);
	const halfLife = kind === "实验" ? 45 : 7;
	const freshness = kind === "普通" || !Number.isFinite(age) ? 1 : 0.5 + 0.5 * 2 ** (-age / halfLife);
	return trust(meta)[0] * (1 + 0.4 * value(meta)) * freshness;
}

export function describe(i: Item, meta?: Quality): string {
	const v = value(meta);
	const kind = category(i);
	return `价值${v > 0 ? "偏高" : v < 0 ? "偏低" : "中性"} · 可信度：${trust(meta)[1]} · ${kind === "普通" ? "长期" : `${kind}（随时间降权）`}${meta?.replacedBy ? " · 已替代" : ""}`;
}

const languages = new Map([
	["中文", "zh"],
	["汉语", "zh"],
	["chinese", "zh"],
	["zh", "zh"],
	["英文", "en"],
	["英语", "en"],
	["english", "en"],
	["en", "en"],
	["日文", "ja"],
	["日语", "ja"],
	["japanese", "ja"],
	["ja", "ja"],
]);

// Match whole assertions only, never a fragment inside a question or comparison.
function assertion(text: string): [string, string] | undefined {
	if (text.length > 160) return;
	const s = text
		.normalize("NFKC")
		.trim()
		.toLowerCase()
		.replace(/[。.！!]$/, "")
		.trim();
	const model = /^(?:默认模型|default model) *(?:是|为|使用|用|设为|:|=|is ) *([a-z0-9][a-z0-9._-]{0,63})$/.exec(
		s,
	)?.[1];
	if (model && !/^(?:unknown|none|null|auto|tbd|unset)$/.test(model)) return ["默认模型", model];
	const framework =
		/^(?:项目)?(前端|后端)?框架 *(?:是|为|使用|采用|用|:|=) *([a-z][a-z0-9.-]*)$/.exec(s) ??
		/^(?:本)?项目(前端|后端)?(?:采用|使用|用) *([a-z][a-z0-9.-]*|[\p{Script=Han}]{1,8}) *框架$/u.exec(s) ??
		/^(?:本)?项目(前端|后端)?(?:采用|使用|用) *(react|vue|angular|svelte|solid|django|flask|fastapi)$/.exec(s);
	if (
		framework?.[2] &&
		!/或|和|与|及|待定|未知|多个|多种|一种|一个|前端|后端|开源|自研|主流|新的|不同|相同|其他|其它|^(?:none|unknown|tbd|unset)$/.test(
			framework[2],
		)
	)
		return [`${framework[1] ?? ""}框架`, framework[2].replace(/^(vue|react)\.?js$/, "$1")];
	const lang =
		/^(?:默认)?(?:回复|回答)语言 *(?:是|为|:|=|使用|用) *(.+)$/.exec(s)?.[1] ??
		/^(?:请|默认|始终)?(?:使用|用) *(.+?) *(?:回复|回答)$/.exec(s)?.[1] ??
		/^(?:reply|response) language *(?:is |:|=) *(.+)$/.exec(s)?.[1];
	const code = lang && languages.get(lang);
	if (code) return ["回复语言", code];
	return;
}

// Caller isolates the binding/session. Report one witness per distinct alternative,
// not the Cartesian product of repeated statements. Never choose a winner.
export function conflicts(items: Item[]): { a: string; b: string; reason: string }[] {
	const groups = new Map<string, { id: string; values: Set<string> }>();
	const out: { a: string; b: string; reason: string }[] = [];
	for (const i of items) {
		if (i.archived) continue;
		const pair = assertion(i.text);
		if (!pair) continue;
		const [key, v] = pair;
		const partition = `${i.scope}:${key}`;
		const group = groups.get(partition);
		if (!group) groups.set(partition, { id: i.id, values: new Set([v]) });
		else if (group.id !== i.id && !group.values.has(v)) {
			group.values.add(v);
			out.push({ a: group.id, b: i.id, reason: `${key}取值不同` });
			if (out.length === 64) break;
		}
	}
	return out;
}
