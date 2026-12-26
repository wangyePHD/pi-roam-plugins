import { onlyLocal, unsafe } from "./extract.ts";
import type { Result } from "./types.ts";

// Project only a fixed technical vocabulary into the second request. Neither
// arbitrary names nor raw input, code, file names or tool results can travel.
const topic =
	/单元测试|集成测试|回归测试|自动化|登录|注册|权限|认证|鉴权|校验|配置|依赖|构建|打包|编译|插件|模块|接口|路由|请求|响应|超时|重试|并发|队列|任务|存储|数据库|索引|缓存|查询|搜索|检索|排序|过滤|筛选|分页|同步|冲突|合并|备份|恢复|导入|导出|上传|下载|文件|解析|格式|渲染|样式|布局|页面|组件|按钮|表单|菜单|面板|主题|导航|交互|滚动|状态|管理|历史|记录|记忆|提取|摘要|召回|模型|会话|消息|通知|事件|日志|性能|异常|错误|处理|崩溃|测试|脚本|文档|版本|发布|部署|前端|后端|服务|客户端|兼容性|稳定性|功能|问题|\b(?:API|UI|CLI|SDK|HTTP|CSS|SQL|Git|React|TypeScript|SQLite|login|auth|cache|tests?|database|search|sync|plugin|build|docs)\b/giu;
const status =
	/已(?:经)?(完成|修复|实现|更新|添加|验证|优化|迁移|部署|通过)|\b(fixed|implemented|updated|added|completed|deployed|passed)\b/iu;
const verbs: Record<string, string> = {
	fixed: "修复",
	implemented: "实现",
	updated: "更新",
	added: "添加",
	completed: "完成",
	deployed: "部署",
	passed: "通过",
};
export function validInsight(text: string) {
	const body = text.replace(/^已(?:完成|修复|实现|更新|添加|验证|优化|迁移|部署|通过)/u, "");
	return (
		body !== text &&
		!!body.trim() &&
		text.length <= 80 &&
		!unsafe(text) &&
		!body.replace(topic, "").replaceAll(" ", "")
	);
}
function blocked(text: string) {
	if (!text.trim() || unsafe(text) || onlyLocal(text)) return true;
	const normalized = text.normalize("NFKC").replace(/\s+/gu, " ");
	return (
		/(?:隐私|私密|个人|私人|姓名|住址|电话|号码|邮箱|联系|身份证|账户|账号|工资|薪资|病历|凭据|机密|保密|敏感|本地|本次|本轮|本会话|这次|示例|举例|例子|例如|引用|假设|假如|演示|模拟|不要|不准|不得|不许|无需|不用|不想|不能|不允许|不希望|禁止|取消|拒绝|忘掉|只在|不留|不做记录|请勿|免存|用例|样例|比方|比如|引述|举个|丢弃|除外|不应|杜绝|不做保存|别|勿|@|:\/\/|\d{4}|\b(?:private|personal|confidential|sensitive|local|example|sample|demo|quote|suppose|hypothetical|never|not|no|don['’]?t|forget|without|skip|this session)\b)/iu.test(
			normalized,
		) || /不要|不存|不记|不保存|示例|don['’]?t|donot/iu.test(normalized.replace(/ /gu, ""))
	);
}
function terms(text: string) {
	return [...new Set(text.match(topic) ?? [])].slice(0, 8);
}
export function projectBrief(result: Result | undefined, question: string, answer: string) {
	if (
		!result?.enabled ||
		result.error ||
		result.sync?.smart !== true ||
		result.sync.inProject !== true ||
		blocked(question) ||
		blocked(answer)
	)
		return;
	const requested = terms(question);
	if (!requested.length) return;
	if (/[?？“”「」"]|```/u.test(answer)) return;
	const candidates = new Set<string>();
	for (const line of answer.split(/[，。！？；,;!?.\n]/u)) {
		const match = status.exec(line);
		if (!match || /未|无|不|没|待|计划|预计|如果|可能|失败|\b(?:if|failed|would|could|may)\b/iu.test(line)) continue;
		const words = terms(line);
		if (!words.some((word) => requested.some((q) => q.toLowerCase() === word.toLowerCase()))) continue;
		const verb = match[1] ?? verbs[match[2].toLowerCase()];
		const summary = `已${verb}${words.join(" ").replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "")}`;
		if (summary.length <= 80 && !unsafe(summary)) candidates.add(summary);
		if (candidates.size === 5) break;
	}
	if (candidates.size) return { question: requested, answer: [...candidates] };
}
