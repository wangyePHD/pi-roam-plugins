import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, invalid } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { fireEvent, waitFor } from "@testing-library/dom";
import { type ChatEntry, RoomKind, type RoomMember } from "../contract.ts";
import { RoomPanel } from "../room-panel.tsx";

const workspace = ids.workspace("pi");
const room = ids.thing("composer", RoomKind);
const host: RoomMember = {
	id: "a",
	role: "主持",
	harness: "pi",
	model: "",
	instruction: "",
	lead: true,
	write: false,
	status: "done",
	output: "",
	error: "",
	durationMs: 0,
	costUsd: 0,
	tokens: 0,
};
const qa = { ...host, id: "b", role: "审阅", lead: false, harness: "codex", model: "gpt-6.3-astra" };
const dev = { ...host, id: "c", role: "开发", lead: false };
const team = [host, qa, dev];
const task = standInValue<string>("校验");
const cwd = standInValue<string>("/work");
const members = standInValue<RoomMember[]>([]);
const status = standInValue<string>("done");
const chat = standInValue<ChatEntry[]>([]);
const question = { id: "q", kind: "user", memberId: "", text: "问题", at: 1 };
const sent: { message: string; memberId?: string; privateOnly?: boolean }[] = [];
const saved: { task?: string; cwd?: string; members?: RoomMember[] }[] = [];
let starts: number;
let delay: Promise<void> | undefined;
let fail: boolean;
let page: PageStandIns;
const box = () => page.screen.getByLabelText<HTMLTextAreaElement>("对成员说");
const button = (name: string) => page.screen.getByRole("button", { name });
const visit = (role: string) => page.user.click(button(`查看 ${role} 的会话`));
const type = (text: string) => page.user.type(box(), text);
const select = async (name: string) => {
	await page.user.click(page.screen.getByRole("combobox", { name: "发给" }));
	await page.user.click(page.screen.getByRole("option", { name }));
};

beforeEach(async () => {
	sent.length = saved.length = starts = 0;
	delay = undefined;
	fail = false;
	task.set("校验");
	cwd.set("/work");
	members.set(team);
	status.set("done");
	chat.set([question]);
	page = await pageStandIns(
		{
			tree: {
				workspace,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: room, kind: RoomKind.name, name: "测试室", ticks: ["read", "write"] }],
			},
			serve: [
				standIn(RoomKind, ({ self }) => ({
					task: () => task.watch(self),
					cwd: () => cwd.watch(self),
					members: () => members.watch(self),
					status: () => status.watch(self),
					chat: () => chat.watch(self),
					mode: () => standInValue("parallel").watch(self),
					createdAt: () => standInValue(1).watch(self),
					configure: async (patch) => {
						saved.push(patch);
						await delay;
						if (fail) throw invalid("args", "保存失败");
						if (patch.task !== undefined) task.set(patch.task);
						if (patch.cwd !== undefined) cwd.set(patch.cwd);
						if (patch.members !== undefined) members.set(patch.members);
						return null;
					},
					start: async () => {
						starts++;
						await delay;
						if (fail) throw invalid("args", "开始失败");
						return null;
					},
					stop: async () => {
						status.set("done");
						return null;
					},
					followUp: async (args) => {
						sent.push(args);
						await delay;
						if (fail) throw invalid("args", "发送失败");
						return null;
					},
				})),
			],
		},
		context,
	);
	page.render(<RoomPanel workspace={workspace} thing={room} onBack={() => {}} />);
	await page.screen.findByLabelText("对成员说");
});

afterEach(async () => {
	await page.close(context);
	assert.deepEqual(page.errors, []);
});

it("does not publish a draft when its recipient is removed, even if their slot is reused", async () => {
	await visit("审阅");
	await type("仅限审阅");
	members.set([host, { ...qa, id: "replacement" }, dev]);
	await page.screen.findByText("自动编排");
	assert.equal(box().value, "");
	await type("{Enter}");
	await visit("审阅");
	assert.equal(box().value, "");
	assert.deepEqual(sent, []);
});

it("parks a private draft on promotion and restores it only on demotion", async () => {
	await visit("审阅");
	await type("私密");
	members.set([{ ...host, lead: false }, { ...qa, lead: true }, dev]);
	await page.screen.findByText(/公开到主会话/);
	assert.equal(box().value, "");
	await type("{Enter}");
	await type("公开问题{Enter}");
	await page.screen.findByText("自动编排");
	members.set(team);
	await visit("审阅");
	await page.screen.findByText("私聊 · 只发给 审阅");
	assert.equal(box().value, "私密");
	await type("{Enter}");
	await waitFor(() =>
		assert.deepEqual(sent, [
			{ message: "公开问题", memberId: "" },
			{ message: "私密", memberId: "b", privateOnly: true },
		]),
	);
});

it("does not turn a sole member's private draft into a public one on implicit promotion", async () => {
	members.set([qa]);
	await visit("审阅");
	await type("请保密");
	members.set([qa, dev]);
	await page.screen.findByText(/公开到主会话/);
	assert.equal(box().value, "");
	assert.ok(button("发送").matches(":disabled"));
	members.set([dev, qa]);
	await page.screen.findByText("私聊 · 只发给 审阅");
	assert.equal(box().value, "请保密");
});

it("keeps public, worker and other worker drafts separate across history and picker navigation", async () => {
	await type("公告");
	await visit("审阅");
	assert.equal(box().value, "");
	await type("审阅内容");
	await select("3 · 开发");
	assert.equal(box().value, "");
	await type("代码细节");
	await select("1 · 主持（编排者）");
	assert.equal(box().value, "公告");
	await page.user.click(button("返回主会话"));
	assert.equal(box().value, "公告");
	await visit("开发");
	assert.equal(box().value, "代码细节");
	await visit("审阅");
	assert.equal(box().value, "审阅内容");
});

it("never promotes a private draft through a public verification retry", async () => {
	chat.set([question, { id: "s", kind: "summary", memberId: "a", text: "待查", at: 2, unverified: true }]);
	await visit("开发");
	await type("不要转发");
	await page.user.click(button("继续核验"));
	await page.screen.findByText("自动编排");
	assert.equal(box().value, "");
	await visit("开发");
	assert.equal(box().value, "不要转发");
	assert.deepEqual(sent, [{ message: "继续核验上一轮未完成的任务", memberId: "" }]);
});

it("keeps failed edits and queued changes until the user can retry saving", async () => {
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	fail = true;
	await page.user.click(button("设置"));
	const folder = page.screen.getByLabelText<HTMLInputElement>("工作目录");
	try {
		await page.user.type(folder, "/new");
		await page.user.type(page.screen.getByLabelText("角色"), "二");
		assert.equal(saved.length, 1);
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(page.screen.queryAllByText("保存中…").length, 0));
	assert.equal(folder.value, "/work/new");
	assert.equal(cwd.value, "/work");
	assert.equal(saved.length, 1);
	fail = false;
	await page.user.click(button("重试保存"));
	await waitFor(() => assert.equal(cwd.value, "/work/new"));
	assert.equal(members.value[2].role, "开发二");
	assert.equal(saved.length, 2);
});

it("does not start a task while an input method is confirming the candidate", async () => {
	chat.set([]);
	const input = await page.screen.findByLabelText("共同任务");
	fireEvent.compositionStart(input);
	fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
	fireEvent.compositionEnd(input);
	fireEvent.keyDown(input, { key: "Enter", metaKey: true, keyCode: 229 });
	await page.user.click(input);
	assert.equal(starts, 0);
});

it("keeps drafts through temporary loss of write access without exposing a send action", async () => {
	await visit("审阅");
	await type("暂停");
	page.behavior.setTicks(room, ["read"]);
	await page.screen.findByText("仅查看");
	assert.equal(page.screen.queryByLabelText("对成员说"), null);
	assert.equal(page.screen.queryByLabelText("发送"), null);
	page.behavior.setTicks(room, ["read", "write"]);
	await page.screen.findByLabelText("对成员说");
	assert.equal(box().value, "暂停");
	assert.deepEqual(sent, []);
});

it("recovers both drafts when a room temporarily has no members", async () => {
	await type("主线");
	await visit("开发");
	await type("细节");
	members.set([]);
	await page.screen.findByText("配置协作成员");
	assert.equal(page.screen.queryByLabelText("对成员说"), null);
	members.set([host, dev]);
	await page.screen.findByLabelText("对成员说");
	await visit("开发");
	assert.equal(box().value, "细节");
	await page.user.click(button("主会话"));
	assert.equal(box().value, "主线");
});

it("does not forward private text through an inline @lead selection", async () => {
	await visit("审阅");
	await type("内部资料@编排者{Enter}");
	await page.screen.findByText(/公开到主会话/);
	assert.equal(box().value, "");
	await type("{Enter}");
	await visit("审阅");
	assert.equal(box().value, "内部资料");
	assert.deepEqual(sent, []);
});

it("preserves an existing worker draft and the public prefix on conflicting inline mention", async () => {
	await visit("开发");
	await type("原稿");
	await page.user.click(button("主会话"));
	await type("新问题@开发{Tab}");
	assert.equal(box().value, "原稿");
	await page.user.click(button("返回主会话"));
	assert.equal(box().value, "新问题");
});

for (const [query, key] of [
	["＠2", "Enter"],
	["@CODEX", "Tab"],
	["@ASTRA", "Enter"],
	["@审阅", "Tab"],
]) {
	it(`routes an inline ${query} with ${key} and preserves the adjacent Unicode prefix`, async () => {
		await type(`📌请看${query}`);
		const option = page.screen.getByRole("option", { name: "2 · 审阅" });
		assert.equal(box().getAttribute("aria-activedescendant"), option.id);
		await page.user.keyboard(`{${key}}`);
		assert.equal(box().value, "📌请看");
		assert.equal(document.activeElement, box());
		assert.deepEqual(sent, []);
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.deepEqual(sent, [{ message: "📌请看", memberId: "b", privateOnly: true }]));
		await page.user.click(button("主会话"));
		assert.equal(box().value, "");
	});
}

it("retains the chosen ID when same-name workers change roster order", async () => {
	members.set([host, qa, { ...dev, role: qa.role }]);
	await type("@审阅");
	await page.user.keyboard("{ArrowUp}{Enter}");
	await type("第三位");
	members.set([host, dev, qa]);
	await page.screen.findByText("私聊 · 只发给 开发");
	assert.equal(box().value, "第三位");
	await type("{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "第三位", memberId: "c", privateOnly: true }]));
});

it("blocks sending while an unresolved mention is active and lets Escape cancel it locally", async () => {
	await visit("开发");
	await type("说明@不存在{Enter}");
	assert.deepEqual(sent, []);
	assert.ok(button("发送").matches(":disabled"));
	assert.ok(page.screen.getByText(/未找到成员/));
	await page.user.keyboard("{Escape}");
	assert.equal(page.screen.queryByText(/未找到成员/), null);
	assert.ok(page.screen.getByText("私聊 · 只发给 开发"));
	assert.equal(box().value, "说明@不存在");
	await page.user.keyboard("{Escape}");
	assert.equal(box().value, "");
	await visit("开发");
	assert.equal(box().value, "说明@不存在");
});

it("does not submit a partial mention to the current conversation via the send button", async () => {
	await type("文档@审");
	assert.ok(button("发送").matches(":disabled"));
	await page.user.click(button("发送"));
	assert.deepEqual(sent, []);
	assert.equal(box().value, "文档@审");
});

it("does not publish via key auto-repeat immediately after selecting a lead", async () => {
	await type("草稿@主持{Enter}");
	fireEvent.keyDown(box(), { key: "Enter", repeat: true });
	await page.user.keyboard("{End}");
	assert.deepEqual(sent, []);
	assert.equal(box().value, "草稿");
});

it("allows email and literal @, preserves line breaks and rejects whitespace-only input", async () => {
	await type("  {Enter}");
	assert.ok(button("发送").matches(":disabled"));
	await page.user.keyboard("a.b+c@example.com");
	assert.equal(page.screen.queryByRole("listbox"), null);
	await page.user.keyboard("{Shift>}{Enter}{/Shift}@{Escape}{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "a.b+c@example.com\n@", memberId: "" }]));
});

it("does not reuse a stale mention range after moving the caret", async () => {
	await type("保留@2");
	await page.user.keyboard("{ArrowLeft}");
	assert.equal(page.screen.queryByRole("listbox"), null);
	await page.user.keyboard("X");
	assert.equal(box().value, "保留@X2");
	assert.deepEqual(sent, []);
});

it("cancels the picker before escaping from a private conversation", async () => {
	await visit("审阅");
	await type("内容");
	const combo = page.screen.getByRole("combobox", { name: "发给" });
	await page.user.click(combo);
	await page.user.keyboard("{ArrowDown}{Escape}");
	assert.equal(combo.getAttribute("aria-expanded"), "false");
	assert.equal(box().value, "内容");
	await page.user.keyboard("{ArrowUp}{ArrowDown}{Enter}");
	assert.equal(document.activeElement, box());
	assert.equal(box().value, "");
	assert.ok(page.screen.getByText("私聊 · 只发给 开发"));
});

it("does not dispatch or leave the thread during IME enter and escape", async () => {
	await visit("审阅");
	await type("候选");
	fireEvent.compositionStart(box());
	for (const key of ["Enter", "Escape"]) fireEvent.keyDown(box(), { key });
	fireEvent.compositionEnd(box());
	for (const key of ["Enter", "Escape"]) {
		fireEvent.keyDown(box(), { key, isComposing: true });
		fireEvent.keyDown(box(), { key, keyCode: 229 });
	}
	await page.user.keyboard("{End}");
	assert.deepEqual(sent, []);
	assert.ok(page.screen.getByText("私聊 · 只发给 审阅"));
	await type("完毕{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "候选完毕", memberId: "b", privateOnly: true }]));
});

it("does not leak late IME input after a live lead switch", async () => {
	await visit("开发");
	await type("私有");
	const old = box();
	fireEvent.compositionStart(old);
	members.set([{ ...host, lead: false }, qa, { ...dev, lead: true }]);
	await page.screen.findByText(/公开到主会话/);
	fireEvent.compositionEnd(old, { data: "内容" });
	fireEvent.input(old, { target: { value: "私有内容" } });
	await type("{Enter}");
	assert.deepEqual(sent, []);
	assert.equal(box().value, "");
});

it("clears only the delivered draft after switching threads during a slow send", async () => {
	await type("未发公告");
	await visit("审阅");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		await type("仅你可见{Enter}");
		await page.user.click(button("主会话"));
		assert.equal(box().value, "未发公告");
		assert.equal(box().disabled, true);
		assert.ok(button("发送").matches(":disabled"));
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "未发公告");
	await visit("审阅");
	assert.equal(box().value, "");
	assert.deepEqual(sent, [{ message: "仅你可见", memberId: "b", privateOnly: true }]);
});

it("does not jump back to main after visiting another thread during a pending public send", async () => {
	await visit("审阅");
	await type("审阅草稿");
	await visit("主持");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		await type("只公开这条{Enter}");
		await visit("审阅");
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "审阅草稿");
	assert.deepEqual(sent, [{ message: "只公开这条", memberId: "" }]);
});

it("keeps a rejected direct message for a deliberate retry, not the public fallback", async () => {
	await visit("审阅");
	fail = true;
	await type("不要丢失{Enter}");
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "不要丢失");
	await page.user.click(button("主会话"));
	assert.equal(box().value, "");
	fail = false;
	await visit("审阅");
	await page.user.click(button("发送"));
	await waitFor(() => assert.equal(box().value, ""));
	assert.equal(sent.length, 2);
	assert.deepEqual(sent[0], sent[1]);
	assert.equal(sent[1].privateOnly, true);
});

it("accepts only one request under same-tick Enter, click and verification retry", async () => {
	chat.set([question, { id: "s", kind: "summary", memberId: "a", text: "待查", at: 2, unverified: true }]);
	await type("手动消息");
	const send = button("发送");
	const verify = button("继续核验");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		fireEvent.keyDown(box(), { key: "Enter" });
		fireEvent.click(send);
		fireEvent.click(verify);
		await waitFor(() => assert.equal(box().disabled, true));
		await page.user.dblClick(send);
		assert.deepEqual(sent, [{ message: "手动消息", memberId: "" }]);
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(box().value, ""));
});

it("disables the composer while running, closes suggestions and restores input after stop", async () => {
	await visit("开发");
	await type("等一等@审");
	assert.ok(page.screen.getByRole("listbox"));
	status.set("running");
	await waitFor(() => assert.equal(box().disabled, true));
	assert.equal(page.screen.queryByRole("listbox"), null);
	await page.user.click(button("停止"));
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "等一等@审");
	assert.deepEqual(sent, []);
});

it("requires a directory without losing the pending private message", async () => {
	cwd.set("   ");
	await visit("审阅");
	await type("保留{Enter}");
	assert.deepEqual(sent, []);
	await page.user.type(await page.screen.findByLabelText("工作目录"), "/work");
	await page.user.click(button("完成设置"));
	assert.equal(box().value, "保留");
	await type("{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "保留", memberId: "b", privateOnly: true }]));
});

it("coalesces a burst of task edits, blocks premature starts and launches once on a committed shortcut", async () => {
	chat.set([]);
	const input = await page.screen.findByLabelText<HTMLTextAreaElement>("共同任务");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		for (let i = 1; i <= 100; i++) fireEvent.input(input, { target: { value: `更新${i}` } });
		await waitFor(() => assert.equal(saved.length, 1));
		assert.equal(input.value, "更新100");
		fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
		assert.ok(button("开始").matches(":disabled"));
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(task.value, "更新100"));
	assert.equal(starts, 0);
	assert.deepEqual(saved, [{ task: "更新1" }, { task: "更新100" }]);
	await waitFor(() => assert.ok(!button("开始").matches(":disabled")));
	fireEvent.keyDown(input, { key: "Enter", metaKey: true });
	await waitFor(() => assert.equal(starts, 1));
});

it("retries failed task changes on further typing and never launches a stale task", async () => {
	chat.set([]);
	const input = await page.screen.findByLabelText<HTMLTextAreaElement>("共同任务");
	fail = true;
	await page.user.type(input, "新");
	await page.screen.findByRole("button", { name: "重试保存" });
	assert.equal(input.value, "校验新");
	assert.ok(button("开始").matches(":disabled"));
	fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
	fail = false;
	await page.user.type(input, "任务");
	await waitFor(() => assert.equal(task.value, "校验新任务"));
	assert.equal(starts, 0);
	assert.equal(page.screen.queryByText("重试保存"), null);
});

it("preserves the selected thread when a task restart fails", async () => {
	await visit("开发");
	await type("备忘");
	await page.user.click(button("设置"));
	await page.user.click(page.screen.getByText("共同任务"));
	fail = true;
	await page.user.click(button("开始"));
	await waitFor(() => assert.equal(starts, 1));
	await page.user.click(button("完成设置"));
	assert.ok(page.screen.getByText("私聊 · 只发给 开发"));
	assert.equal(box().value, "备忘");
});

it("does not submit intermediate IME text on an accidental pointer press", async () => {
	await type("候选中");
	fireEvent.compositionStart(box());
	await page.user.click(button("发送"));
	assert.deepEqual(sent, []);
	fireEvent.compositionEnd(box());
	await page.user.click(button("发送"));
	await waitFor(() => assert.deepEqual(sent, [{ message: "候选中", memberId: "" }]));
});

it("rebuilds a mention only after composition completes", async () => {
	await type("@");
	fireEvent.compositionStart(box());
	fireEvent.input(box(), { target: { value: "@审阅" }, isComposing: true });
	await waitFor(() => assert.equal(page.screen.queryByRole("listbox"), null));
	fireEvent.compositionEnd(box());
	await page.screen.findByRole("option", { name: "2 · 审阅" });
	await page.user.keyboard("{Enter}确认{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "确认", memberId: "b", privateOnly: true }]));
});

it("does not erase late input settling after a submission", async () => {
	await type("已提交");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		fireEvent.keyDown(box(), { key: "Enter" });
		fireEvent.input(box(), { target: { value: "新的输入" } });
		await waitFor(() => assert.equal(box().disabled, true));
		assert.equal(box().value, "新的输入");
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "新的输入");
	assert.deepEqual(sent, [{ message: "已提交", memberId: "" }]);
});

it("stops a rejected in-flight DM from crossing into the newly public lead thread", async () => {
	await visit("审阅");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	fail = true;
	try {
		await type("内部讨论{Enter}");
		members.set([{ ...host, lead: false }, { ...qa, lead: true }, dev]);
		await page.screen.findByText(/公开到主会话/);
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(box().disabled, false));
	assert.equal(box().value, "");
	await type("{Enter}");
	assert.deepEqual(sent, [{ message: "内部讨论", memberId: "b", privateOnly: true }]);
	members.set(team);
	await page.screen.findByText("私聊 · 只发给 审阅");
	assert.equal(box().value, "内部讨论");
});

it("does not dispatch against a partially saved configuration", async () => {
	await visit("开发");
	await type("使用新目录");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		await page.user.click(button("设置"));
		await page.user.type(page.screen.getByLabelText("工作目录"), "/new");
		await page.user.click(button("完成设置"));
		await type("{Enter}");
		assert.deepEqual(sent, []);
		assert.equal(box().value, "使用新目录");
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.equal(cwd.value, "/work/new"));
	await page.user.click(button("完成设置"));
	await type("{Enter}");
	await waitFor(() => assert.deepEqual(sent, [{ message: "使用新目录", memberId: "c", privateOnly: true }]));
});

it("can retry a failed autosave from the main header after closing settings", async () => {
	await page.user.click(button("设置"));
	fail = true;
	await page.user.type(page.screen.getByLabelText("工作目录"), "2");
	await page.user.click(button("完成设置"));
	assert.equal(cwd.value, "/work");
	fail = false;
	await page.user.click(button("重试保存"));
	await waitFor(() => assert.equal(cwd.value, "/work2"));
	assert.equal(saved.length, 2);
});

it("runs only once for a same-tick shortcut and launch click", async () => {
	chat.set([]);
	const input = await page.screen.findByLabelText("共同任务");
	const launch = button("开始");
	const gate = Promise.withResolvers<void>();
	delay = gate.promise;
	try {
		fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
		fireEvent.click(launch);
		await waitFor(() => assert.equal(starts, 1));
		assert.ok(launch.matches(":disabled"));
	} finally {
		gate.resolve();
	}
	await waitFor(() => assert.ok(!launch.matches(":disabled")));
	assert.equal(starts, 1);
});
