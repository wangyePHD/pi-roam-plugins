import { brief } from "./distill.ts";
import type { Turn } from "./types.ts";

// Match entire utterances, not prefixes: even a two-character question can need recall.
const chatter =
	/^(?:你好呀?|您好|大家好|嗨|哈喽|在吗|早|早安|早上好|中午好|下午好|晚上好|晚安|再见|拜拜|谢谢(?:你|啦|了)?|多谢|辛苦了?|不客气|没事|没问题|收到(?:了)?|知道了|明白了?|了解了?|懂了|好(?:的|吧|呀|啊|嘞)?|行|可以|对(?:的)?|是的|嗯+|哦+|哈哈+|不错|太好了|赞|棒|确认|同意|hi|hey|hello(?: there)?|good (?:morning|afternoon|evening|night)|how are you|bye|goodbye|thanks?(?: a lot)?|thank you(?: very much)?|thx|ok(?:ay)?|yes|yep|yeah|no|nope|sure|fine|great|nice|cool|perfect|sounds good|all right|alright|got it|understood|noted|confirmed|agreed)$/iu;

export function trivial(text: string): boolean {
	const s = text.trim();
	if (s.length > 64) return false;
	return s
		.normalize("NFKC")
		.split(/(?:[\p{P}\p{Extended_Pictographic}\p{Emoji_Modifier}]|\uFE0F)+/u)
		.every((part) => !part.trim() || chatter.test(part.trim()));
}

const temporary =
	/临时|暂时|仅限今天|只限今天|本对话|这次对话|本场对话|当前对话|这段对话|这轮|这一轮|本次|本轮|本会话|这次|当前会话|\b(?:temporar(?:y|ily)|for now|just once|today only|(?:this|current) (?:turn|conversation|reply|answer|response|session|chat|time|round))\b/iu;
const optOut =
	/(?:不(?:要|能|用|许|准|可|得|想|允许|希望|需要)?|禁止|拒绝|别|勿|无需).{0,24}(?:记|存|保留|提取|总结|上传|同步|上云|分享|共享|发送|发给|外传|外发|提交|推送)|仅限本地|只在本地|仅本地|只存本地|本地限定|只留本地|不上报|不出设备|\b(?:do not|don['’]?t|never|no|avoid|skip|without).{0,48}(?:upload|sync|send|transmit|submit|shar(?:e|ing)|push|cloud|save|store|log|record|remember|retain|summari[sz]e|memory|model)|\b(?:offline only|local[ -]only|off the record)\b/iu;

export function eligible(turn: Turn): boolean {
	if (typeof turn?.question !== "string" || typeof turn.answer !== "string") return false;
	const { question, answer } = turn;
	// Check both full strings before any clipping, including whitespace-split directives.
	if (!brief(question, answer) || trivial(question) || trivial(answer)) return false;
	return [question, answer].every((part) => {
		const normalized = part.normalize("NFKC").replace(/\s+/gu, " ");
		const compact = normalized.replace(/ /gu, "");
		return (
			!temporary.test(normalized) && !temporary.test(compact) && !optOut.test(normalized) && !optOut.test(compact)
		);
	});
}
