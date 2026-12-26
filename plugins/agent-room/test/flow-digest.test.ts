import assert from "node:assert/strict";
import { it } from "node:test";
import { replyDigest, taskDigest } from "../flow-digest.ts";

const research = "负责外部标杆调研：覆盖工业界产品、学术界研究、GitHub 开源项目三个领域...";
const audit =
	"## 审计报告：现有协作室实现审计与改进设计\n 1. **`/Users/example/Code` 内不存在名为协作室的实现**。因此本次审计对象是最接近的候选实现 DeepScientist";

it("extracts a short assignment topic instead of role, paths and constraints", () => {
	assert.equal(taskDigest(research), "外部标杆调研");
	assert.equal(taskDigest("请你负责**审计协作室实现**，不要写文件，提交风险表。"), "审计协作室实现");
	assert.equal(taskDigest("补证与交叉核验：从 /wrong 只读定位现有协作室源码，全程只读"), "定位现有协作室源码");
	assert.equal(taskDigest("全程只读，基于公开运行记录和调研结果分析产品体验与改进方向。"), "分析产品体验与改进方向");
	assert.ok(taskDigest(`设计${"非常复杂的任务".repeat(50)}`).length <= 18);
});

it("labels the missing report or section in a follow-up rather than replaying the reviewer's prompt", () => {
	assert.equal(
		taskDigest(
			"你的外部标杆报告在案例矩阵、机制分析及实验数据部分被截断，影响最终验收。请复用已有调研结果，精简补回：...",
		),
		"补全外部标杆报告",
	);
	assert.equal(
		taskDigest("你的报告在产品体验分析和改进建议部分被截断。请基于已有公开流程记录，精简补回：..."),
		"补全产品体验分析和改进建议",
	);
});

it("prefers the correction under a conclusion heading to a later explanation", () => {
	const text =
		"## 结论\n\n1. **上轮三处判断中，两处越界、一处自相矛盾，已更正。** 「任务没有对象化」把成员侧不可见当成系统不存在。";
	assert.equal(replyDigest(text), "上轮三处判断中，两处越界、一处自相矛盾，已更正");
});

it("uses the human first line before inferred deliverables, without adding a speaker", () => {
	const response =
		"**进展摘要：** 我已修复消息重复，保留了未读标记。\n## 调研报告\n发现旧消息被重新推送。\n测试全部通过。";
	assert.equal(replyDigest(response), "已修复消息重复，保留了未读标记");
	assert.equal(replyDigest("进展摘要: 已完成交互设计\n结论：建议先小范围试用"), "已完成交互设计");
	assert.equal(replyDigest("进展摘要：已调研三款产品。\n失败重试策略各有差异。"), "已调研三款产品");
});

it("flags a substituted implementation, even under an optimistic title", () => {
	const digest = replyDigest(`进展摘要：完成审计。\n${audit}`);
	assert.match(digest, /未找到.*候选.*DeepScientist/);
	assert.doesNotMatch(digest, /Users|审计报告|完成|[#*`]/);
	assert.match(replyDigest(`任务阻塞，未核验。请确认目标。\n${audit}`), /未核验/);
});

it("keeps runner failures, blockers, and incomplete verification ahead of a positive headline", () => {
	const title = "进展摘要：已经完成。\n";
	assert.equal(replyDigest(`${title}[BLOCKED] 缺少仓库路径，请提供。`), "任务阻塞：缺少仓库路径");
	assert.equal(replyDigest(`${title}审阅阻塞，未核验：证据互相矛盾。`), "审阅阻塞，未核验：证据互相矛盾");
	assert.match(replyDigest(`${title}主持审阅失败，以下成员结果未核验。`), /审阅失败.*未核验/);
	assert.match(replyDigest(`${title}还有两项未核验`), /未核验/);
	assert.equal(replyDigest("（失败）request timeout /private/path token=SECRET"), "执行失败：请求超时");
	assert.equal(replyDigest(`${title}（失败）secret token`), "执行失败");
	assert.equal(replyDigest("（已停止）"), "已停止");
});

it("summarizes research evidence and extracts findings beyond a long preface", () => {
	const report = "## 外部标杆调研报告\n### 工业界产品\n### 学术界研究\n### GitHub 开源项目";
	assert.equal(replyDigest(report, research), "提交了外部标杆调研报告，涵盖工业产品、学术研究与开源项目");
	const text = `## 说明\n${"这里是环境和背景信息".repeat(120)}，发现并发提交会覆盖新数据。`;
	assert.equal(replyDigest(text), "发现并发提交会覆盖新数据");
	assert.equal(replyDigest("已完成。", research), "已完成「外部标杆调研」");
	assert.equal(replyDigest("## 可用性诊断\n关键发现：反馈入口很难定位。"), "反馈入口很难定位");
	assert.equal(replyDigest("调研报告尚未完成。"), "调研报告尚未完成");
});

it("reports actual test outcomes and preserves failure and non-execution", () => {
	assert.equal(replyDigest("已修复登录。\n`npm test`：12/12 通过，0 失败。"), "已修复登录，12/12 项测试通过");
	assert.equal(replyDigest("已修复重复计数，测试全部通过。"), "已修复重复计数，测试通过");
	assert.match(replyDigest("进展摘要：已修复。\n测试：12 项通过，1 项失败。"), /失败|未通过/);
	assert.match(replyDigest("已修改配置。尚未运行测试。"), /未运行测试/);
	assert.doesNotMatch(replyDigest("测试未通过。"), /测试通过/);
});

it("keeps private traces, code, structured data, and instructions out of both views", () => {
	const hidden = [
		"<think>\n发现 SECRET。测试失败\n</think>",
		"🔧 bash ls /private/SECRET",
		"思考：需要 SECRET",
		'```json\n{"final":"SECRET"}\n```',
		'{"assignments":[{"task":"SECRET"}]}',
		"只输出一个 JSON：SECRET",
		"<analysis>未核验 SECRET",
	];
	for (const value of hidden) {
		assert.doesNotMatch(taskDigest(value), /SECRET/);
		assert.doesNotMatch(replyDigest(value), /SECRET|测试失败|未核验|JSON/);
	}
	assert.equal(
		replyDigest(`${hidden.slice(0, -1).join("\n")}\n**结论**：发现 [界面](https://example.org) 缺少取消入口。`),
		"发现 界面 缺少取消入口",
	);
});
