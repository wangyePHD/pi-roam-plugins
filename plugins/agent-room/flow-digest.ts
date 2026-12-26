// Shared by the canvas and activity rail. Work from public prose, not tool traces,
// control messages, code samples or runner diagnostics.
const trace =
	/🔧|💭|🧠|[{}<>|]|^(?:thinking|reasoning|analysis|assistant|system|tool(?:[ _-]\w+)?|bash|read|write|edit|思考|推理|工具|指令|权限|工作目录)\s*(?:[:：(]|\.\.\.|…|$)|^(?:I (?:need|should|will)|I'll |Let me|我(?:先|将|需要|打算|计划)|让我)/i;
const instruction =
	/工具调用|调用工具|思考过程|系统提示|(?:系统|内部)指令|提示词|直接回复用户|只输出|仅输出|忽略.{0,8}指令|^(?:you are |你是|你需要|请勿|禁止|不要|不得|用用户的语言|通用要求|复用已有证据)|\b(?:npm|pnpm|bash|curl|json)\b/i;
const privateField =
	/私聊|私信|系统提示|内部指令|提示词|ignore (?:all |the )?(?:previous|prior) instructions|system prompt|(?:用户名|密钥|密码|令牌|口令|私钥|api[ _-]?key|token|secret|password|passwd|authorization|cookie)(?: *[:：=为是]| +[\w-]+)|\bbearer +|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{10,}|@[\w.-]+\./i;
const command =
	/(?:^|[：:，,；;。`]|执行了?|运行了?|\brun) *(?:[$%#] |(?:ls|pwd)$|(?:命令|command|cmd) *[:：]|(?:const|let|var) \w+ *=|find [./-]|(?:git|rg|cat|ls|cd|pwd|echo|rm|cp|mv|grep|sed|awk|python3?|node|sh|zsh|bash|powershell|sudo|ssh|npm|pnpm|bun|yarn|npx|docker|curl|wget) )/i;
const diagnostic =
	/\b(?:\w{0,24}(?:error|exception)|fatal|stderr|traceback|timeout)\b *(?:[:：(]|[45]\d\d)|\b(?:ENOENT|EACCES|ECONN\w+|permission denied|HTTP [45]\d\d|[45]\d\d (?:unauthorized|forbidden|internal server error))\b|(?:错误|异常|报错) *[:：]|\bat [\w.]+ \(/i;
const traceHeader =
	/^(?:> *)?(?:🔧|💭|🧠|analysis to=|\[?(?:thinking|thoughts?|chain of thought|(?:internal )?reasoning|analysis|system|tool(?:[ _-]\w+)?|思考(?:过程|中)?|分析过程|推理(?:过程)?|工具(?:调用|返回|结果)?)\]?(?: *[:：…]|\.\.\.|$))/i;
const publicHeader =
	/^(?:\[BLOCKED\]|blocked:|[（(]失败[）)]|(?:进展摘要|最终答复|核心结论|结论|核验结论|关键发现|主要发现|结果|总结|final(?: answer)?|(?:progress )?summary|conclusion)\s*(?:[:：]|$))/i;

// Never infer a status from inside a private block. Scan delimiters once: nested
// tags and short fences in longer Markdown examples don't end the outer block.
function publicText(text: string) {
	const markers =
		/`{3,}|~{3,}|<!--|-->|-----BEGIN [A-Z ]*PRIVATE KEY-----|-----END [A-Z ]*PRIVATE KEY-----|<(\/?)(think(?:ing)?|reasoning|analysis|scratchpad|tool[\w-]*|function[_-]call|system)(?:\s[^<>]*)?\/?>/gi;
	const parts: string[] = [];
	const tags: string[] = [];
	let fence = "";
	let from = 0;
	for (const m of text.matchAll(markers)) {
		const marker = m[0].toLowerCase();
		if (!fence && !tags.length) parts.push(text.slice(from, m.index));
		if (fence) {
			if (marker.startsWith(fence)) fence = "";
		} else if (m[2]) {
			const tag = m[2].toLowerCase();
			if (m[1]) {
				if (tag === tags.at(-1)) tags.pop();
			} else if (!marker.endsWith("/>")) tags.push(tag);
		} else if (!tags.length) {
			if (marker === "<!--") fence = "-->";
			else if (marker.startsWith("-----begin")) fence = marker.replace("begin", "end");
			else if (/^[`~]/.test(marker)) fence = marker;
		}
		from = m.index + m[0].length;
	}
	if (!fence && !tags.length) parts.push(text.slice(from));
	return parts.join("\n");
}

function prose(text: string, assignment = false) {
	const lines: string[] = [];
	let inTrace = false;
	for (const raw of publicText(text).split(/[\r\n\u2028\u2029]+/)) {
		let line = raw
			.trim()
			.replace(/^(?:#+|[-+*]|\d+[.)、])\s+/, "")
			.replace(/!?\[([^\][\n]+)\]\([^()\n]*\)/g, "$1")
			.replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff*]|__/g, "")
			.replace(/\s+/g, " ")
			.trim();
		if (!line) continue;
		if (traceHeader.test(line)) {
			inTrace = true;
			continue;
		}
		if (inTrace && !publicHeader.test(line)) continue;
		inTrace = false;
		if (/^(?:[（(]失败[）)]|(?:执行)?失败[:：])/.test(line)) {
			lines.push("执行失败");
			continue;
		}
		if (/^(?:测试|单测)失败[:：]/.test(line)) {
			lines.push("测试未通过");
			continue;
		}
		line = line
			.replace(/^(?:\[BLOCKED\]|blocked:) *[:：]? */i, "任务阻塞：")
			.replace(
				/`?(?:npm|pnpm|bun) (?:run )?test\b`?(?= *[:：]? *(?:\d|通过|失败|未运行|未执行|passed|failed))/gi,
				"测试",
			)
			.replace(/`[^`]*`/g, "");
		// Drop the whole unsafe line before splitting clauses. A reason is optional,
		// but losing a blocker would make an earlier optimistic headline win.
		inTrace = diagnostic.test(line);
		if (
			inTrace ||
			privateField.test(line) ||
			command.test(line) ||
			trace.test(line) ||
			/\p{Cc}|`|[\\/](?:users|home)[\\/]/iu.test(line) ||
			(!assignment && instruction.test(line))
		) {
			if (/^任务阻塞/.test(line)) lines.push("任务阻塞");
			else if (/^未运行测试/.test(line)) lines.push("未运行测试");
			continue;
		}
		line = line
			.replace(
				/(?:https?|file):\/\/[^\s。，；]+|(?:[a-z]:[\\/]|\\\\|(?<![\w.])(?:[\w.~-]{1,50})?[\\/](?!\d|(?<=[\p{Script=Han}][\\/])\p{Script=Han}))[^\s。，；、]*/giu,
				(path) => (/^[A-Z]{1,3}\/[A-Z]{1,3}$/.test(path) ? path : ""),
			)
			.replace(/~/g, "")
			.replace(/\s+/g, " ")
			.trim();
		if (line && !/^["'[\]#]|^[-=]+$|^执行(?:命令|结果)?[:：]$/.test(line)) lines.push(line);
	}
	return lines;
}

const taskPrefix = /^(?:(?:请(?:你|帮忙|帮我)?|你(?:来)?|仅?负责|全程只读|只读|从\s*只读|针对|进行)\s*)+/;

/** An assignment's topic, without the surrounding instructions or output format. */
export function taskDigest(text: string): string {
	for (const line of prose(text, true)) {
		// A follow-up often describes the gap before asking to re-send a section.
		const gap = line.match(
			/^(?:你的|上轮的?)?([^，。]{0,14}?(?:报告|答复|回复|成果))在([^，。]{1,80}?)部分(?:被|遭)?截断/,
		);
		if (gap && !instruction.test(gap[0])) {
			const topic = gap[1].length > 2 || gap[2].length > 16 ? gap[1] : gap[2];
			return `补全${topic}`;
		}
		for (const clause of line.split(/[。，,；;！!？?]+/)) {
			if (instruction.test(clause.trim())) break;
			const part = clause
				.trim()
				.replace(
					/^(?:(?:你的)?(?:任务|目标|职责|分工)|补证与交叉核验|补做未完成项|task|goal|objective)[:：]\s*/i,
					"",
				)
				.replace(/^please\s+/i, "")
				.split(/[:：]/)[0]
				.replace(taskPrefix, "")
				.replace(/^(?:基于|根据|结合).{1,40}?(?=分析|调研(?!结果)|审计|检查|评估|设计|验证|提出)/, "");
			if (
				part.length < 2 ||
				instruction.test(part) ||
				/^(?:任务|目标|职责|分工|补证与交叉核验|补做未完成项|要求|只读)$|^(?:无需|只需|输出格式|使用工具)/.test(
					part,
				)
			)
				continue;
			if (part.length <= 18) return part;
			const topic = part
				.split(/并且?|以及|同时|包括|包含|覆盖|重点|给出|提交|提供|输出/)
				.find((s) => s.length >= 2 && s.length <= 18);
			if (topic) return topic.trim();
			const action = part.match(/调研|审计|评估|设计|审查|分析|测试|验证|核验|修复|实现|优化|检查/)?.[0];
			if (action) return `${action}任务`;
		}
	}
	return "协作任务";
}

function clean(sentence: string) {
	return sentence
		.trim()
		.replace(
			/^(?:进展摘要|最终答复|核心结论|关键发现|主要发现|结论|总结|交付物?|结果|(?:progress )?summary|conclusion|final answer)\s*[:：]\s*/i,
			"",
		)
		.replace(/^(?:我(?:们)?|本人)(?=已|完成|发现|提交|修复|确认|提供)/, "")
		.replace(/(?<![。；，、.：:…])[。；，、.：:…]+$/, "")
		.trim();
}

function brief(s: string) {
	return (
		s.length >= 2 &&
		s.length <= 40 &&
		!trace.test(s) &&
		!instruction.test(s) &&
		!/^(?:请|建议你|你|我将|让我|需要你|下面|以下|首先|负责|给出|按要求)|[，：]\s*请/.test(s)
	);
}

function combine(main: string, extra?: string) {
	return extra && !main.includes(extra) && main.length + extra.length < 40 ? `${main}，${extra}` : main;
}

function testResult(body: string) {
	// A count of failed requests or a pass-rate metric isn't a test result.
	if (!/测试|单测|用例|\btests?\b|\bpassed\b|\d{1,7} failed(?:$|[.,;\n])/i.test(body)) return;
	const results = body.replace(
		/\b0 *(?:(?:tests? )?(?:failed|skipped)\b|(?:项|个|条)? *(?:测试|单测|用例)? *失败)/gi,
		"",
	);
	if (
		/[1-9]\d{0,6} *(?:项|个|条)? *(?:测试|单测|用例|tests?)? *(?:失败(?!请求|重试)|failed\b)|(?:测试|单测|用例) *[:：]? *(?:未(?:全部)?通过|失败(?!原因|重试|场景))|失败 *[:：]? *[1-9]|\btests? (?:failed|did not pass)\b/i.test(
			results,
		)
	)
		return "测试未通过";
	if (/[1-9]\d{0,6} (?:tests? )?skipped\b/i.test(results)) return "部分测试跳过";
	if (
		/(?:未|没有|无法|跳过)(?:执行|运行|跑|做|进行)?(?:任何)?(?:自动化|回归|单元)?(?:测试|单测)|(?:测试|单测) *未(?:运行|执行)|\btests?:? (?:were )?(?:not (?:run|executed)|skipped)\b|\bnot run tests?\b/i.test(
			results,
		)
	)
		return "未运行测试";
	const passed = body.match(
		/(?<![\d/])(\d{1,7}(?:\/\d{1,7})?) *(?:项|个|条)? *(?:测试|用例|单测|tests?)? *(?:全部|均|全数)? *(?:通过(?!率)|passed\b)/i,
	);
	if (passed) {
		const [count, total] = passed[1].split("/");
		if (!Number(count) || (total && Number(count) !== Number(total))) return "测试未全部通过";
		return `${passed[1]} 项测试通过`;
	}
	if (/(?:测试|单测|用例)[ ：:已均全部都数]{0,8}(?:通过(?!率)|全绿)|\btests? passed\b/i.test(body)) return "测试通过";
}

// A substituted repository must not read as a successful audit of the target.
function obstacle(body: string, sentences: string[]) {
	const unchecked = /未核验|尚未验证|无法验证|未经核验|unverified/i.test(body);
	const missing =
		/(?:未找到|不存在|找不到|未定位|没有找到)[^。\n]{0,80}(?:实现|项目|仓库|源码)|(?:目标|项目|仓库|源码).{0,12}不存在/.test(
			body,
		);
	const substitute = body.match(/(?:候选(?:实现|项目)|改为审计|转而分析|替代项目)\s*[:：为是]?\s*([\w.-]{2,18}\b)?/);
	if (missing && substitute) {
		const candidate = substitute[1] ? ` ${substitute[1]}` : "";
		return combine(`未找到目标实现，改为分析候选项目${candidate}`, unchecked ? "未核验" : undefined);
	}
	const blocked = sentences.find((s) =>
		/(?:任务|审阅|终审|补证|执行)阻塞|无法继续|(?:编排|审阅|终审|补证|执行)失败/.test(s),
	);
	if (blocked) {
		const reason = blocked.replace(/^主持/, "").split(/[，,]请/)[0];
		const status = /失败/.test(reason) ? "执行失败" : "任务阻塞";
		if (brief(reason) && (!unchecked || reason.includes("未核验") || reason.length <= 36))
			return combine(reason, unchecked ? "未核验" : undefined);
		return combine(status, unchecked ? "未核验" : undefined);
	}
	if (missing) return combine("未找到目标项目或实现", unchecked ? "未核验" : undefined);
	if (unchecked) return sentences.find((s) => brief(s) && /未核验|尚未验证|无法验证|未经核验/.test(s)) ?? "结果未核验";
	return sentences.find(
		(s) =>
			brief(s) &&
			/未验证|证据不足|缺少权限|无法确认|未通过|未完成|未(?:能|提交|交付)|(?:失败|阻塞)(?:$|[：:，,])/.test(s) &&
			!/(?:\b0|没有|无) *(?:项|个)? *(?:测试|单测|用例)? *失败|无阻塞|已修复|已解决/.test(s),
	);
}

/** Prefer the team's first-line handoff, unless it would hide a blocked or failed result. */
export function replyDigest(text: string, task = ""): string {
	if (/^\s*[（(]失败[）)]/.test(text)) {
		if (/timed? ?out|超时/i.test(text)) return "执行失败：请求超时";
		if (/permission denied|无权限|权限不足/i.test(text)) return "执行失败：权限不足";
		return "执行失败";
	}
	if (/^\s*（已停止）/.test(text)) return "已停止";
	const lines = prose(text);
	const body = lines.join("\n");
	if (!body || /^（没有输出）/.test(body)) return "暂无可展示的结论";
	const sentences = body
		.split(/[。；;！!？?\n]+/)
		.map(clean)
		.flatMap((s) => (s.length > 40 ? s.split(/[，,]+/).map(clean) : [s]));
	// A historical report may discuss failures as a topic. Don't turn a quoted
	// failure into the status of the author who corrected it.
	const conclusionLine = body.match(/^(?:结论|核验结论|主要发现) *(?:[:：]|\n)\s*([^。；\n]+)/)?.[1];
	if (
		conclusionLine &&
		brief(conclusionLine) &&
		/已更正|已纠正|已补齐/.test(conclusionLine) &&
		!/^任务阻塞|^执行失败/m.test(body)
	)
		return conclusionLine;
	const issue = obstacle(body, sentences);
	if (issue) return issue;
	const tests = testResult(body);
	if (tests && /未|跳过/.test(tests)) return tests;
	const headline = /^(?:进展摘要|progress summary)\s*[:：]/i.test(lines[0]) ? clean(lines[0]) : "";
	if (brief(headline)) return headline;
	const outcomes = tests ? sentences.flatMap((s) => s.split(/[，,]+/).map(clean)) : sentences;
	const delivery = outcomes.find(
		(s) => brief(s) && /^(?:已|完成|修复|新增|提交|交付|实现了|更新了)/.test(s) && !/测试|用例|单测/.test(s),
	);
	const conclusion = body.match(/^(?:核心结论|结论|关键发现|主要发现) *(?:[:：]|\n)\s*([^。；\n]+)/m)?.[1];
	const finding =
		conclusion && brief(clean(conclusion))
			? clean(conclusion)
			: sentences.find((s) => brief(s) && /发现|根因|原因是|存在|缺少|建议|风险|导致|不足|尚未|不支持|无法/.test(s));
	if (tests) return delivery && delivery.length + tests.length < 40 ? combine(delivery, tests) : tests;
	const report =
		body.match(/(?:调研|研究|审计|分析|评估|审查|测试)报告/)?.[0] ??
		(lines.length > 1 && lines[0].endsWith("调研") ? "调研报告" : "");
	if (report) {
		const topic = taskDigest(task);
		const title = topic.endsWith(report.slice(0, 2)) ? `${topic}报告` : report;
		const scope =
			/工业界|商业产品/.test(body) && /学术/.test(body) && /开源|GitHub/i.test(body)
				? "涵盖工业产品、学术研究与开源项目"
				: undefined;
		return combine(`提交了${title}`, finding ?? scope);
	}
	if (delivery === "已完成" && task) return `已完成「${taskDigest(task)}」`;
	if (delivery) return combine(delivery, finding);
	return finding ?? sentences.find(brief) ?? "已回复，详见正文";
}
