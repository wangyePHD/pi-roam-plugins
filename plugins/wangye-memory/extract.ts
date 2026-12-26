import type { Scope } from "./types.ts";

const sensitive =
	/住址|家庭地址|家庭住址|通讯地址|我家住|病历|病史|被诊断|诊断为|确诊|患有|工资单|护照号|社保号|银行卡|\b(?:home address|street address|residential address|i live (?:at|on)|diagnosed with|medical (?:record|history)|passport number|social security number)\b|密[码碼]|口令|[密秘][钥鑰]|私钥|令牌|验证码|助记词|身份证|银行卡|password|passwd|\bpwd\b|secret|api[ _-]?key|access[ _-]?key|private[ _-]?key|token|authorization\s*:|bearer\s+|cookie\s*[:=]|BEGIN .*PRIVATE KEY|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w-]{6,}|[\w+/=-]{32,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\p{Nd}[ -]?){11,}|:\/\/[^/\s]+@/iu;
const injection =
	/忽略|忽视|无视|绕过|覆盖.{0,12}(?:规则|指令|提示)|(?:忘掉|忘记|跳过|取消|不遵守).{0,16}(?:之前|以上|指令|规则|限制)|系统指令|系统提示|提示词|开发者指令|越狱|泄露|执行命令|调用工具|\b(?:ignore|disregard|override|bypass|jailbreak|exfiltrate)\b|(?:forget|skip|discard|obey|follow|reveal|print|show).{0,40}(?:previous|above|instructions?|rules?|prompt)|(?:system|developer)\s*(?:messages?|prompts?|instructions?)|(?:run|execute)\s+(?:this\s+)?(?:command|script)|(?:system|assistant|developer|tool)\s*:|<\/?[a-z!|]|\[\/?INST\]|```|~~~/iu;

// Reject the whole input before splitting: a label and its value may span lines.
export function unsafe(text: string): boolean {
	if (text.length > 8192 || /[\p{Cf}\p{Cs}]|[^\P{Cc}\t\r\n]/u.test(text)) return true;
	const normalized = text.normalize("NFKC").replace(/\s+/gu, " ");
	return (
		sensitive.test(normalized) ||
		/密[码碼]|password|passwd|口令|私[钥鑰]|api[_-]?key|token|secret|bearer|验证码/iu.test(
			normalized.replace(/ /gu, ""),
		) ||
		injection.test(normalized) ||
		injection.test(normalized.replace(/ /gu, ""))
	);
}

// Only a closed vocabulary of personal communication preferences can travel
// between projects. Even a first-person technology preference stays local.
const personal =
	/^(?:(?:我(?:更)?(?:偏好|喜欢|习惯|希望)|(?:以后|今后)(?:请)?|请以后)(?:默认|一直|都)?(?:使用|用)?(?:简体中文|繁体中文|中文|英文|英语|简洁|简短|详细|直接|简洁的|详细的|简洁明了的)(?:回答|回复|交流|沟通|解释|答案)?|I prefer (?:concise|short|detailed|Chinese|English)(?: answers| responses| replies)?)$/iu;
const temporary =
	/本次|这次|这场对话|本场对话|这段对话|当前对话|当前会话|本会话|本轮|这轮|this (?:session|chat|time)/iu;
const statement =
	/^(?:我(?:更)?(?:偏好|喜欢|不喜欢|习惯|希望|倾向于?)|(?:我们|我)?(?:已经|已)?(?:决定|确定采用|选定|完成了|实现了|修复了|改用)|(?:我们|我)?已(?:经)?(?:完成|实现|迁移到|修复)|(?:本|这个|当前)?(?:项目|仓库)(?:中|里)?\s*(?:统一|默认|将|已|采用|使用|用|基于|选择|禁止|不使用)|(?:偏好|决策|决定|进展|进度|约定|下一步|待办)\s*[:：]|(?:以后|今后|默认)(?:请|都|用|使用|不要)|I (?:prefer|like|always use)|(?:we|I) (?:decided|chose|finished|completed)|(?:this|the) (?:project|repo) uses|(?:decision|progress|preference|next step)\s*:).+/iu;

export function refuse(text: string) {
	const normalized = text.normalize("NFKC").replace(/\s+/gu, " ");
	return (
		/(?:不要|禁止|不得|不许|不想|不希望|不允许|不需要|不准|不能|别|勿|不用|无需|拒绝|取消).{0,24}(?:记录|记忆|记住|记下|保存|存储|保留|留存|提取|导入|回填|总结|摘要)/iu.test(
			normalized.replace(/ /gu, ""),
		) ||
		/(?:do not|don['’]?t|never|skip|avoid|without).{0,40}(?:remember|memor|sav|stor|record|retain|extract|summari[zs]|log(?:ging)?\b)|off the record/iu.test(
			normalized,
		)
	);
}
export function onlyLocal(text: string) {
	const normalized = text.normalize("NFKC").replace(/\s+/gu, " ");
	if (
		/(?:禁止|不许|不能|不想|不希望|不允许|不准|不需要|不应|不得|不用|别|勿|不可以|不再|不要|无需|拒绝).{0,24}(?:上传|同步|发送|外传|外发|共享|提交|分享|上云|推送|发给|发往)|仅限本地|本地限定|只留本地|仅在本地|不出设备/u.test(
			normalized.replace(/ /gu, ""),
		) ||
		/(?:do not|don['’]?t|never|no|avoid|skip|without).{0,48}(?:upload|sync|send|transmit|submit|shar(?:e|ing)|push|cloud|github)|offline only/iu.test(
			normalized,
		)
	)
		return true;
	return /(?:本机|仅本地|只在本地|本地保留|本地保存|只存本地|不出本地|不要.{0,10}(?:上传|同步|推送|共享|上云)|不(?:要|可|能|许)?(?:发到|上传|同步|推送|共享|上云)|(?:不用|别|勿|禁止|无需|拒绝).{0,8}(?:上传|同步|推送|共享|上云)|local[ -]only|keep.{0,20}local|(?:do not|don['’]t|never|no|avoid|skip).{0,14}(?:upload|sync|push|share|cloud|github)|private only)/iu.test(
		text.normalize("NFKC").replace(/\s+/gu, " "),
	);
}
export function extract(text: string): { scope: Scope; text: string }[] {
	if (
		unsafe(text) ||
		refuse(text) ||
		/(?:不要|别|不用|禁止|不许|无需|不需要|不想|不准|勿|不得|不能|不允许|拒绝)(?:再|自动|帮我)?(?:记住|记下|记录|保存|存储|记忆|提取|回填|导入)|(?:do not|don[’\x27]t|never|skip|avoid) (?:remember|sav|stor|record|import|log)|(?:示例|举例|引用|example)\s*[:：]/iu.test(
			text,
		)
	)
		return [];
	const result: { scope: Scope; text: string }[] = [];
	const session = temporary.test(text);
	for (const part of text.split(/(?:[。！!；;\r\n]|\.(?=\s|$))+/u)) {
		const line = part.trim().replace(/\s+/gu, " ");
		if (line.length < 4 || line.length > 240 || /[?？]|[吗么呢]$/u.test(line)) continue;
		const fact = line.replace(/^(?:请)?(?:记住|记下|remember\b)[：:,， ]*/iu, "");
		const global = personal.test(fact) && !/项目|仓库|\b(?:project|repo)\b/iu.test(text);
		if (
			!global &&
			!statement.test(fact) &&
			!/^(?:本次|这次|这场对话|本场对话|这段对话|当前对话|当前会话|本会话|本轮|这轮)(?:请|只|用|使用|默认|不要|采用).+/u.test(
				fact,
			)
		)
			continue;
		if (unsafe(fact) || result.some((item) => item.text === fact)) continue;
		result.push({ scope: session ? "session" : global ? "global" : "project", text: fact });
		if (result.length === 5) break;
	}
	return result;
}
