// Match explicit outstanding acceptance, not every mention of an untested optional item.
// This also classifies legacy summaries which did not yet store `unverified`.
export function unresolved(text: string) {
	const body = text.replace(/```[\s\S]*?```|`[^`\n]*`/g, " ").replace(/\*\*|__/g, "");
	if (
		/(?:本轮|本次|上轮|上一轮|历史|核心|关键|整体)[^。！？\n]{0,24}(?:未核验[^。！？\n]{0,12}(?:尚未|仍未|未能)解除|仍未通过验收|仍未完成核验)|不能宣布全部核验完成/.test(
			body,
		) ||
		/(?:验收|核验)(?:结论|状态|结果)?[：:]\s*(?:尚|仍)?未(?:通过|完成)(?=[。！？；，\s]|$)/.test(body) ||
		/\b(?:core|critical|overall) verification (?:is |remains )(?:still )?(?:incomplete|pending)\b/i.test(body)
	)
		return true;
	// Restrict short verdicts to a whole clause: “证据不足以证明增长” and
	// “错误口令验证未通过” are findings, not missing answers.
	return body.split(/[，。；：！？,.!?:;\n]/).some((part) => {
		const clause = part.trim();
		return (
			/(?:本轮|本次|核心|关键|整体)(?:的|任务|部分|结论|目标|结果|项){0,2}(?:仍然?|尚|还)?未能?(?:完成)?(?:通过验收|核验|核实|验证)$/.test(
				clause,
			) ||
			/(?:^|本轮|本次|核心|关键|整体)(?:核验|验收|验证)(?:结论|状态|结果)?(?:尚|还|仍然?)?未(?:完成|通过)$/.test(
				clause,
			) ||
			/^(?:仍有未核验项|(?:仍|尚)?未核验|(?:无法|未能|不能)(?:完成)?核验)$/.test(clause) ||
			/(?:^|本轮|本次|核心|关键|必要)证据(?:仍然?|尚|还)?(?:不足|缺失)$/.test(clause)
		);
	});
}
