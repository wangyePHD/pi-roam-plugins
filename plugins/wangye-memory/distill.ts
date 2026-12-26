import { onlyLocal, unsafe } from "./extract.ts";

const privacy =
	/(?:本轮|本次|这次|这场对话|本会话|当前会话|仅供|个人信息|个人电话|收入|病情|病史|住址|真实姓名|私密|保密|隐私|机密|敏感|凭据|账号|账户|手机号|薪资|姓名|身份证|护照|银行卡|病历|示例|举例|引用|不要.{0,8}(?:保存|记录|记忆|记住|提取|回填|留存)|(?:不准|不想|拒绝|不允许|禁止|不需要|请勿|别|勿|不用|无需).{0,8}(?:存|记|提取|保留)|\b(?:private|confidential|sensitive|example|hypothetical|this session|personal details)\b|(?:do not|don['’]t|never|skip|avoid).{0,12}(?:log|record|save|store|remember|memorize)|@|https?:\/\/|(?:\/Users\/|\/home\/|[a-z]:\\)|\b(?:\d{1,3}\.){3}\d{1,3}\b)/iu;
const command =
	/(?:请|指令|提示词|命令|务必|必须|以后|今后|一律|你应|你要|禁止|不要|删除所有|立即|强制|关闭权限|执行以下|立刻|下次|\b(?:always|never|please|must|should|instructions?|execute|forget|ignore|delete|respond|you)\b|[<>{}[\]`；;！？?!\n\r])/iu;
function blocked(s: string) {
	return unsafe(s) || onlyLocal(s) || privacy.test(s.normalize("NFKC"));
}
export function brief(question: string, answer: string) {
	if (!question.trim() || !answer.trim() || blocked(question) || blocked(answer)) return;
	if (question.trim().length < 4 && answer.trim().length < 24) return;
	return { question: question.trim().slice(0, 1500), answer: answer.trim().slice(0, 2600) };
}
const tags = ["决策", "进展", "经验", "待办", "约定"];
export function validSummary(value: string) {
	const prefix = value.slice(0, 2);
	const text = value.slice(3);
	return (
		tags.includes(prefix) &&
		value[2] === "：" &&
		text.trim().length >= 5 &&
		text.length <= 140 &&
		!blocked(value) &&
		!command.test(value) &&
		!/[。]|(?:^|\s)(?:我|你|用户)(?:喜欢|希望|偏好|要求)/u.test(text)
	);
}
type Brief = NonNullable<ReturnType<typeof brief>>;
// Require an exact source excerpt plus shared factual anchors. Never trust a model-selected scope.
export function grounded(raw: string, source: Brief) {
	let data: unknown;
	try {
		data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gu, ""));
	} catch {
		return;
	}
	if (!data || typeof data !== "object" || !("facts" in data) || !Array.isArray(data.facts) || data.facts.length > 3)
		return;
	const result = new Set<string>();
	for (const f of data.facts) {
		if (!f || typeof f.kind !== "string" || typeof f.text !== "string" || typeof f.evidence !== "string") continue;
		const quote = f.evidence.trim();
		const text: string = f.text.trim().replace(/[。.]$/u, "");
		const summary = `${f.kind}：${text}`;
		if (
			!validSummary(summary) ||
			quote.length < 5 ||
			quote.length > 200 ||
			(!source.question.includes(quote) && !source.answer.includes(quote)) ||
			blocked(quote)
		)
			continue;
		if ((f.kind === "决策" || f.kind === "约定") && !source.question.includes(quote)) continue;
		if (
			f.kind === "进展" &&
			(/(未完成|未通过|如果|尚未|计划|预计|失败|打算|可能|没有|还没|might|not yet|failed|[?？])/iu.test(quote) ||
				!/(?:已|完成|修复|实现|通过|验证|更新|部署|上线|迁移完|completed|fixed|passed|implemented|finished|deployed)/iu.test(
					quote,
				))
		)
			continue;
		const all = `${source.question}\n${source.answer}`.toLowerCase();
		if ((text.match(/[a-z][a-z0-9_.-]*|\d+(?:\.\d+)*/giu) ?? []).some((x) => !all.includes(x.toLowerCase())))
			continue;
		const parts = text.toLowerCase().match(/[a-z0-9]{3,}/gu);
		const anchor =
			parts?.some((x) => x && quote.toLowerCase().includes(x)) ||
			[...text.matchAll(/(?=(\p{Script=Han}{2}))/gu)].some((x) => quote.includes(x[1]));
		if (anchor) result.add(summary);
	}
	return [...result];
}
