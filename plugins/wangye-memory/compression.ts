import type { Item } from "./types.ts";

// A recall-only key. Keep the entire ordered payload, including case, operators,
// negation and version strings. Similarity scores miss one-character reversals.
function fact(text: string) {
	const body = text.trim().replace(/[。]$/u, "").trimEnd();
	if (!body) return text;
	return body
		.replace(/^(决策|进展|经验|待办|约定)[:：] */u, "$1：")
		.replace(/^(决策：|约定：)?(?:本项目|当前项目|项目) *(?:采用|使用) *(?=[a-zA-Z])/u, "$1项目使用")
		.replace(/^(我偏好|我喜欢|用户偏好|用户喜欢)(?:使用|用)?(中文|英文)(?:回答|回复)$/u, "$1$2回复");
}

// Call on one visible pool. Keep winners in their original positions, not
// the positions of the first duplicates. No pairwise scans or writes to items.
export function compress(items: Item[]): Item[] {
	const winners = new Map<string, number>();
	const skipped = new Set<number>();
	for (const [index, item] of items.entries()) {
		const key = `${item.scope}:${item.archived}:${!!item.localOnly}:${fact(item.text)}`;
		const previous = winners.get(key);
		if (previous !== undefined) {
			const old = items[previous];
			if (old.pinned !== item.pinned ? old.pinned : old.updated >= item.updated) {
				skipped.add(index);
				continue;
			}
			skipped.add(previous);
		}
		winners.set(key, index);
	}
	return items.filter((_, index) => !skipped.has(index));
}
