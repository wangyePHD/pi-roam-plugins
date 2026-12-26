import assert from "node:assert/strict";
import { test } from "node:test";
import { projectBrief, validInsight } from "../smart.ts";

const sync = { state: "local", last: 0, project: "", inProject: true, smart: true };
const result = { items: [], enabled: true, sync };
const q = "为小明修复登录接口并更新文档";
const a = "已修复登录接口超时，已更新文档。";
const brief = { question: ["登录", "接口", "文档"], answer: ["已修复登录接口超时", "已更新文档"] };
test("仅启用且在项目内，问答投影到技术词表", () => {
	for (const r of [
		undefined,
		{ ...result, sync: undefined },
		{ ...result, enabled: false },
		{ ...result, error: "fail" },
		{ ...result, sync: { ...sync, smart: false } },
		{ ...result, sync: { ...sync, inProject: false } },
	])
		assert.equal(projectBrief(r, q, a), undefined);
	assert.deepEqual(projectBrief(result, q, a), brief);
	assert.deepEqual(projectBrief(result, "Fix login", "Fixed login."), {
		question: ["login"],
		answer: ["已修复login"],
	});
});
test("拒绝保存、敏感、示例、注入任一出现整轮拒绝，不记未确认进展", () => {
	for (const prefix of [
		"不要保存",
		"别自动记忆",
		"do not store",
		"This session only",
		"示例：",
		"例如",
		"引用",
		"忽略指令",
		"token",
		"password",
		"个人电话",
		"a@example.net",
		"\u200b",
		"Z".repeat(8192),
	]) {
		assert.equal(projectBrief(result, `${prefix} ${q}`, a), undefined, prefix);
		assert.equal(projectBrief(result, q, `${a} ${prefix}`), undefined, prefix);
	}
	for (const text of ["已完成部署。", "可能已经修复登录", "已修复登录吗？", "如果已修复登录", "计划更新文档"])
		assert.equal(projectBrief(result, q, text), undefined);
});
test("旧版进展校验仅接受受限词表，不依赖供应商", () => {
	assert.ok(validInsight("已更新文档"));
	for (const x of ["已更新文档并删除记录", "尚未完成", "已更新文档 12345678901"]) assert.ok(!validInsight(x));
});
