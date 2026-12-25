export function nativeName(text: string) {
	return text
		.replace(/[\s\p{Cc}]+/gu, " ")
		.trim()
		.slice(0, 100)
		.replace(/[\ud800-\udbff]$/u, "")
		.trimEnd();
}
export function meaningful(raw: string) {
	const s = raw.replace(/[\s\p{P}\p{S}]/gu, "");
	return (
		s.length >= 2 &&
		!/^(你好呀?|您好|嗨|在吗|谢谢|好的|继续|可以|明白|hello|hi|hey|ok|thanks|test|测试|修复了吗|好了吗|继续吧|可以了|还有呢|然后呢|再试试|没问题|不对|没用|还是不行)$/i.test(
			s,
		)
	);
}
export function clean(raw: string) {
	return raw
		.slice(0, 3000)
		.replace(/```[\s\S]*?```/gu, " ")
		.replace(/https?:\/\/\S+|\S+@\S+|(?:密码|token|secret|password|api[_ -]?key)\s*[:=：]?\s*\S+|[\w-]{24,}/giu, " ")
		.replace(/[\p{Cc}\p{Cf}]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}
const shift =
	/^(?:现在|接下来|然后|我们|请|再|让我们|好[的了]?[，, ]*)*(?:换(?:一?个)?(?:话题|主题|问题)|另(?:一?个问题|起话题)|转到新主题|不谈这个了|new topic\b|switch topics?\b)[：:,，。\s]*/iu;
export function changed(request: string, previous: string) {
	const next = request.replace(shift, "");
	return next !== request && meaningful(next) && next.length >= 4 && !next.includes(previous);
}
function limit(text: string) {
	let result = "";
	let count = 0;
	for (const word of text.match(/[A-Za-z0-9][A-Za-z0-9_+#.-]*|\p{Script=Han}|\s/gu) ?? []) {
		if (count >= 20 || result.length + word.length > 52) break;
		result += word;
		if (word !== " ") count++;
	}
	return result.trim();
}
// A sidebar title is a memory aid. Keep a concrete short phrase instead of padding
// it to a quota, and leave actions in the order a person would say them.
const opener =
	/^(?:(?:你好呀?|麻烦你?|请问|请你?|可以|能否|帮我|给我|我想(?:要)?|我需要|能不能|可不可以|帮忙|你能|please\b|how can i\b|can you\b)\s*)+/iu;
const lookup = /^(?:看一?下|看看|查一?下|查查|查找|查[询詢]|查看|搜一?下|搜搜|了解一?下|告诉我|找一?下|了解)\s*/u;
const symptom = /(?:不动|不行|不生效|没反应|无反应|不起作用|不了|打不开|失败|异常|出错|报错|崩溃|卡住|闪退|超时)/u;
const task =
	/^(?:如何|怎么|为什么|为啥|想让|给|把|让|实现|修复|优化|分析|排查|配置|设计|添加|开发|检查|对比|解释|编写|解决|改进|安装|部署|更新|重构|调试|整理|改造|增加|接入|写|做|搭建|fix\b|add\b|build\b)/iu;
function phrase(raw: string) {
	const text = raw
		.replace(opener, "")
		.replace(lookup, "")
		.trim()
		.replace(/^(优化|排查|修复|改进|调整|配置|分析|整理|检查|改造)(?:一下|现有的?|当前的?|这个)+/u, "$1")
		.replace(/(?<!今天|明天|昨天|最近|现在)的(?=股价|股價|价格|市值|汇率|行情)/gu, "")
		.replace(/(?:是多少|怎么样了|呢|吧|呀|啊)$/u, "")
		.replace(/^(?:fix|debug)\s+/iu, "修复 ")
		.replace(/^install\s+/iu, "安装 ")
		.replace(/^deploy\s+/iu, "部署 ");
	if (symptom.test(text)) return text.replace(/^(?:排查|修复|解决)\s*/u, "").replace(/(?:的?问题)$/u, "");
	return text;
}
function heading(reply: string) {
	for (const line of reply.slice(0, 1800).split("\n")) {
		const label = line.trim().match(/^(?:#{1,3}\s+(.{3,48})|\*\*(.{3,48})\*\*)$/u);
		if (!label) continue;
		const text = clean(label[1] ?? label[2] ?? "").replace(/^\d+[.、]\s*/u, "");
		if (
			!meaningful(text) ||
			/^(?:概述|小结|结论|总结|建议|现状|分析|解决方案|具体步骤|下一步|参考资料|详细说明|注意事项|主要内容|问题分析|核心功能|已完成|结果|原因)$/u.test(
				text,
			)
		)
			continue;
		const name = limit(text);
		if (name.length >= 3 && name.length <= 40) return name;
	}
	return "";
}
function linkTopic(request: string, reply: string) {
	const label = heading(reply);
	if (label) return label;
	try {
		const site = new URL(request).hostname.replace(/^www\./iu, "");
		return site && site.length <= 38 ? site : "";
	} catch {
		return "";
	}
}
export function local(request: string, reply: string) {
	const raw = request.trim();
	if (/^https?:\/\/\S+$/iu.test(raw)) return linkTopic(raw, reply);
	const text = clean(request.slice(0, 3000).replace(/\n/gu, "。")).replace(shift, "");
	const candidates = text
		.split(/[。！？!?；;，,]/u)
		.map((x) => x.trim())
		.filter(meaningful)
		.map((x, i) => {
			const value = phrase(x);
			const score =
				(task.test(value) || symptom.test(value) || lookup.test(x.replace(opener, "")) ? 6 : 0) +
				(value.length >= 4 ? 2 : 0) -
				(value.length > 45 ? 3 : 0) -
				(/^(?:我非常喜欢|我最近|我的需求|功能要求|参考插件|技术要求|设计要求|我现在|背景|目前)/u.test(value)
					? 5
					: 0) -
				i * 0.35;
			return { value, score };
		})
		.filter((c) => meaningful(c.value));
	const source = candidates.sort((a, b) => b.score - a.score)[0]?.value ?? "";
	const title = limit(source).replace(/[.\s]+$/u, "");
	if (!title) return heading(reply);
	if (source.length > title.length + 3) {
		const alt = heading(reply);
		if (alt && source.match(/[a-z0-9]{2,}|[\p{Script=Han}]{2}/giu)?.some((w) => alt.includes(w))) return alt;
	}
	if (source.length <= title.length + 3) return title;
	return title.replace(/(?:以及|并且|或者|一个|的|和|与|对|把|为|在|及)$/u, "").trim() || title;
}
export function accept(raw: string) {
	const s = raw
		.trim()
		.replace(/^标题[：:]\s*/u, "")
		.replace(/^[“「"]|[”」"]$/gu, "")
		.replace(/[。！？!?]+$/u, "");
	const n = s.match(/\p{Script=Han}/gu)?.length ?? 0;
	return n > 0 &&
		n <= 20 &&
		s.length >= 3 &&
		s.length <= 50 &&
		s === clean(s) &&
		!/[<>`\n]/u.test(s) &&
		!/(?:问题分析与解决方案|操作步骤与注意事项|故障排查与修复方案|相关说明|行情查询|网页内容解读)$/u.test(s)
		? s
		: "";
}
type Candidate = { id: string; cost: { input: number; output: number } };
export function cheap<T extends Candidate>(models: readonly T[]) {
	const score = (m: T) => 4 * m.cost.input + m.cost.output;
	return models
		.filter((m) => m.cost.input > 0 && m.cost.output > 0 && Number.isFinite(score(m)))
		.sort((a, b) => score(a) - score(b))[0];
}
