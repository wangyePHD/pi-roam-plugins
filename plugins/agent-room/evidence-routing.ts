/** Keep the full user message once in each prompt. Never deduplicate a substring of it. */
export function referenceRequest(assignment: string, request: string) {
	const original = request.trim();
	if (assignment.trim() === original) return "同用户最新需求";
	return original.length >= 32 ? assignment.replaceAll(original, "〔同用户最新需求〕") : assignment;
}

/** Questions are directed, not broadcasts. The lead still receives every report. For
 * large teams attach named and quoted evidence, conflicts, and deliberate comparisons.
 * A role name or a quote selects evidence here, never another agent to run. */
export function peerContext<T extends { member: { id: string; role: string }; text: string }>(
	peers: T[],
	question: string,
	roster: readonly { id: string }[],
) {
	if (
		peers.length <= 3 ||
		/全部成员|所有成员|全体|所有报告|各方|所有人|全部报告|each member|all (?:reports|workers|members)/i.test(question)
	)
		return peers;
	const refs = new Set(
		Array.from(question.matchAll(/(?:#|成员\s*|member\s*)(\d+)/gi), (m) => roster[Number(m[1]) - 1]?.id),
	);
	const quotes = Array.from(question.matchAll(/[“`「"]([^”`」"\n]{2,180})[”`」"]/g), (m) => m[1]);
	function includes(text: string, token: string) {
		if (!token) return false;
		for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + 1)) {
			if (/^\w/.test(token) && /\w/.test(text[i - 1] ?? "")) continue;
			if (/\w$/.test(token) && /[\w-]/.test(text[i + token.length] ?? "")) continue;
			return true;
		}
		return false;
	}
	const selected = peers.filter(({ member, text }) => {
		const role = member.role.trim();
		return (
			refs.has(member.id) ||
			includes(question, member.id) ||
			includes(question, role) ||
			quotes.some((q) => includes(text, q)) ||
			/冲突|分歧|反例|相矛盾|测试失败|未通过|证据不足|counterexample|contradict|disagree|conflict/i.test(text)
		);
	});
	if (
		!selected.length &&
		/对照|交叉|其他成员|他人|比较|比对|分歧|反例|冲突|cross.check|compare|disagree/i.test(question)
	)
		return peers;
	return selected;
}

/** Attribute identical evidence to every reporter, but copy its content only once. */
export function formatPeers<T extends { text: string }>(
	peers: T[],
	name: (peer: T) => string,
	excerpt: (text: string) => string,
) {
	const sources = new Map<string, string[]>();
	for (const peer of peers) {
		const text = peer.text.trim();
		if (!text) continue;
		const group = sources.get(text) ?? [];
		group.push(name(peer));
		sources.set(text, group);
	}
	return [...sources].map(([body, names]) => `${names.join("、")}：${excerpt(body)}`).join("\n");
}
