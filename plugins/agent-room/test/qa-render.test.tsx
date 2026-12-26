import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { flushSync } from "react-dom";
import { type ChatEntry, RoomKind, type RoomMember } from "../contract.ts";
import { RoomFeed } from "../room-feed.tsx";
import { RoomPanel } from "../room-panel.tsx";
import { Roster } from "../room-roster.tsx";

const workspace = ids.workspace("pi");
const room = ids.thing("qa-render", RoomKind);
const roomChat = standInValue<ChatEntry[]>([]);
const roomMembers = standInValue<RoomMember[]>([]);
let page: PageStandIns;
beforeEach(async () => {
	page = await pageStandIns(
		{
			tree: {
				workspace,
				kind: ids.kind("pi.things.pi"),
				name: "Global",
				things: [{ thing: room, kind: RoomKind.name, name: "压力测试", ticks: ["read"] }],
			},
			serve: [
				standIn(RoomKind, ({ self }) => ({
					task: () => standInValue("").watch(self),
					cwd: () => standInValue("").watch(self),
					mode: () => standInValue("parallel").watch(self),
					createdAt: () => standInValue(1).watch(self),
					status: () => standInValue("running").watch(self),
					members: () => roomMembers.watch(self),
					chat: () => roomChat.watch(self),
					start: async () => null,
					stop: async () => null,
					configure: async () => null,
					followUp: async () => null,
				})),
			],
		},
		context,
	);
});
afterEach(async () => {
	await page.close(context);
	assert.deepEqual(page.errors, []);
});

const lead: RoomMember = {
	id: "a",
	role: "主持",
	harness: "pi",
	model: "",
	instruction: "",
	lead: true,
	write: false,
	status: "running",
	output: "",
	error: "",
	durationMs: 0,
	costUsd: 0,
	tokens: 0,
};
const worker = { ...lead, id: "b", role: "测试", lead: false, status: "done" };
function entry(id: string, kind: string, memberId: string, text: string): ChatEntry {
	return { id, kind, memberId, text, at: 1 };
}
const task = "验证兼容性";
const report = `进展摘要：完成兼容性验证\n${"内部报告：覆盖三种设备。".repeat(90)}`;
function history(n: number) {
	return Array.from({ length: n }, (_, i) => [
		entry(`u${i}`, "user", "", `共同问题 ${i}`),
		entry(`p${i}`, "plan", "a", JSON.stringify({ assignments: [{ member: 2, task }] })),
		entry(`m${i}`, "member", "b", report),
		entry(`s${i}`, "summary", "a", JSON.stringify({ final: `汇总结果 ${i}` })),
	]).flat();
}
function show(chat: ChatEntry[], members = [lead, worker], selected = "", running = true, jump = (_: string) => {}) {
	const props = { chat, members, running, selected };
	flushSync(() =>
		page.render(
			<>
				<RoomFeed {...props} task="" />
				<Roster {...props} jump={jump} select={() => {}} settings={() => {}} close={() => {}} />
			</>,
		),
	);
}

const long = [...history(250), entry("live", "user", "", "后续问题")];
const many = [
	entry("q", "user", "", "多轮复查"),
	...Array.from({ length: 100 }, (_, i) => entry(`r${i}`, "member", "b", report)),
];
for (const [name, chat] of [
	["1001 history entries", long],
	["100 reports", many],
] as const) {
	it(`streams over ${name} without rebuilding completed workflows`, (t) => {
		const start = performance.now();
		show(chat);
		const mount = performance.now() - start;
		const nodes = document.querySelectorAll("[aria-label='成员会话'] *").length;
		const mounted = page.rendered("Workflow").length;
		const tick = performance.now();
		for (let i = 1; i <= 10; i++) show(chat, [{ ...lead, output: `🔧 内部流 ${i}` }, { ...worker }]);
		const elapsed = performance.now() - tick;
		const updates = page.rendered("Workflow").length;
		t.diagnostic(
			`mount ${mount.toFixed(1)}ms, ${nodes} feed elements, ${mounted} workflows; 10 frames ${elapsed.toFixed(1)}ms, ${updates} workflow updates`,
		);
		assert.ok(mounted > 0 && mounted < 10);
		assert.equal(updates, 0);
	});
}

it("reuses existing report digests as more rounds arrive", (t) => {
	show(many);
	page.rendered("Lane");
	const start = performance.now();
	let chat = many;
	for (let i = 0; i < 10; i++) {
		chat = [...chat, entry(`extra-${i}`, "member", "b", `${report}\n追加 ${i}`)];
		show(chat);
	}
	t.diagnostic(`10 more reports ${(performance.now() - start).toFixed(1)}ms`);
	assert.equal(document.querySelectorAll("[data-status]").length, 110);
	assert.equal(page.rendered("Lane").length, 10);
});

const feed = () => page.screen.getByLabelText("成员会话");
const rail = () => page.screen.getByLabelText("协作动态", { selector: "aside" });
const recent = () => [...rail().querySelectorAll<HTMLButtonElement>("button[data-state]")];
const rawButton = (root: Element) => root.querySelector<HTMLButtonElement>("button[aria-expanded]")!;

it("only updates the changed stream inside an open parallel log", async () => {
	const chat = [entry("q", "user", "", "多路并发")];
	const active = Array.from({ length: 8 }, (_, i) => ({
		...worker,
		id: `w${i}`,
		output: `${i} 路`,
		status: "running",
	}));
	show(chat, active);
	assert.equal(page.rendered("Stream").length, 0);
	await page.user.click(rawButton(feed()));
	assert.equal(page.rendered("Stream").length, 8);
	show(
		chat,
		active.map((m, i) => ({ ...m, output: i === 2 ? "单路更新" : m.output })),
	);
	assert.equal(page.rendered("Stream").length, 1);
	assert.match(feed().textContent, /单路更新/);
	await page.user.click(rawButton(feed()));
	show(chat, active);
	assert.equal(page.rendered("Stream").length, 0);
	assert.doesNotMatch(feed().textContent, /单路更新|0 路/);
});

it("gives promoted answers a single jump target pointing to the full conclusion", () => {
	const chat = history(1);
	chat[3] = { ...chat[3], memberId: "b", text: chat[2].text.split("\n")[1] };
	show(chat, [lead, worker], "", false);
	assert.equal(document.querySelectorAll('[data-entry="m0"]').length, 1);
	assert.ok(document.querySelector('article[data-entry="m0"]'));
});

const direct = [entry("dm", "user", "b", "私下提问"), entry("r", "member", "b", "定向回复")];
it("retains every recent public jump through intervening private and empty turns on the room page", async () => {
	roomMembers.set([lead, worker]);
	roomChat.set([
		...history(12),
		...direct,
		...Array.from({ length: 15 }, (_, i) => entry(`none-${i}`, "user", "", `空轮 ${i}`)),
	]);
	page.render(<RoomPanel workspace={workspace} thing={room} onBack={() => {}} />);
	await page.screen.findByLabelText("成员会话");
	const ids = ["s11", "m11", "p11", "s10", "m10", "p10", "s9", "m9"];
	assert.equal(recent().length, ids.length);
	const reached: string[] = [];
	for (const [i, button] of recent().entries()) {
		const target = feed().querySelector<HTMLElement>(`[data-entry=${ids[i]}]`);
		assert.ok(target);
		target.scrollIntoView = () => reached.push(ids[i]);
		await page.user.click(button);
		assert.ok(target.closest("details")?.open);
	}
	assert.deepEqual(reached, ids);
	await page.user.click(rawButton(feed().querySelector("[data-focus-turn]")!));
	page.rendered("Workflow");
	roomMembers.set([{ ...lead, output: "实际推送" }, worker]);
	await within(feed()).findByText("实际推送");
	assert.equal(page.rendered("Workflow").length, 0);
});

it("mounts old results on demand and releases them when folded", async () => {
	show(long);
	const old = feed().querySelector("details")!;
	assert.equal(feed().querySelectorAll("details").length, 250);
	assert.equal(old.querySelector("[data-workflow]"), null);
	await page.user.click(old.querySelector("summary")!);
	await within(old).findByText("汇总结果 0");
	await page.user.click(rawButton(old));
	assert.match(old.textContent, /内部报告/);
	show(long, [{ ...lead, output: "只在当前轮" }, worker]);
	assert.ok(old.open);
	assert.doesNotMatch(old.textContent, /只在当前轮/);
	await page.user.click(old.querySelector("summary")!);
	await waitFor(() => assert.equal(old.querySelector("[data-workflow]"), null));
});

it("keeps an opened result when it falls outside the jump window", async () => {
	const chat = history(2);
	show(chat);
	const old = feed().querySelector("details")!;
	await page.user.click(old.querySelector("summary")!);
	await page.user.click(rawButton(old));
	show([...chat, ...history(20).slice(8)]);
	assert.ok(old.open);
	assert.match(old.textContent, /内部报告/);
	assert.equal(feed().querySelector("[data-focus-turn]")?.getAttribute("data-focus-turn"), "u19");
});

it("keeps the public result focused during a private stream, without leaking across selections", async () => {
	const chat = [...history(2), direct[0]];
	const active = [
		{ ...lead, status: "done" },
		{ ...worker, status: "running", output: "定向草稿" },
	];
	show(chat, active);
	assert.ok(feed().querySelector("details[open]"));
	assert.match(feed().textContent, /定向草稿/);
	assert.doesNotMatch(rail().textContent, /定向草稿|私下提问/);
	for (const selected of ["a", "c"]) {
		show(chat, [...active, { ...worker, id: "c" }], selected);
		assert.doesNotMatch(feed().textContent, /定向草稿|私下提问/);
	}
	show(chat, active, "b");
	assert.match(feed().textContent, /私下提问.*定向草稿/);
	show([...chat, direct[1]], [lead, worker], "b", false);
	assert.match(recent()[0].textContent, /私聊.*定向回复/);
	show([...chat, direct[1]], [lead, worker], "a", false);
	assert.doesNotMatch(feed().textContent + rail().textContent, /私下提问|定向回复/);
	assert.equal(feed().querySelector("[data-focus-turn]")?.getAttribute("data-focus-turn"), "u1");
});

it("invalidates graph and activity on same-id corrections, including blocked summaries", async () => {
	const chat = history(1);
	show(chat);
	const blocked = { ...chat[3], unverified: true, text: "本轮核验失败\n\n内部复制的报告" };
	const correction = { ...chat[2], text: "（失败）请求超时" };
	show([...chat.slice(0, 2), correction, blocked]);
	assert.equal(feed().querySelector('[data-entry="m0"]')?.getAttribute("data-status"), "失败");
	assert.match(recent()[1].textContent, /超时/);
	assert.match(recent()[0].textContent, /未核验/);
	assert.doesNotMatch(rail().textContent + feed().textContent, /内部复制的报告|汇总结果 0/);
	await page.user.click(rawButton(feed()));
	assert.match(feed().textContent, /内部复制的报告/);
	show(chat);
	assert.equal(feed().querySelector('[data-entry="m0"]')?.getAttribute("data-status"), "已回复");
	assert.match(recent()[0].textContent, /汇总结果 0/);
});

for (const [status, expected] of [
	["running", "进行中"],
	["queued", "等待中"],
	["failed", "失败"],
	["stopped", "已停止"],
]) {
	it(`refreshes live lanes on status ${status} even when chat is unchanged`, () => {
		const chat = history(1).slice(0, 2);
		show(chat, [lead, { ...worker, status: "done" }], "", false);
		assert.ok(feed().querySelector('[data-status="未交付"]'));
		show(chat, [lead, { ...worker, status: status === "running" ? "queued" : "running" }]);
		show(chat, [lead, { ...worker, status }]);
		assert.ok(feed().querySelector(`[data-status="${expected}"]`));
	});
}

it("retains frozen plan roles but updates the current member list and selection", () => {
	const chat = history(1);
	chat[1] = {
		...chat[1],
		roster: JSON.stringify([
			["a", "", "", "", "过去主持"],
			["b", "", "", "", "过去执行人"],
		]),
	};
	show(chat);
	show(chat, [{ ...worker, role: "新名称" }, lead]);
	assert.match(feed().textContent, /过去执行人/);
	assert.match(rail().textContent, /新名称/);
	show(
		chat,
		[
			{ ...worker, lead: true },
			{ ...lead, lead: false },
		],
		"b",
	);
	assert.ok(feed().querySelector("[data-workflow]"));
	show(chat, [lead, worker], "b");
	assert.equal(feed().querySelector("[data-workflow]"), null);
});

it("keeps a long flat thread intact without rerendering old answers", () => {
	const chat = Array.from({ length: 100 }, (_, i) => [
		entry(`uq${i}`, "user", "", `问题 ${i}`),
		entry(`ar${i}`, "member", "b", `回复 ${i}`),
	]).flat();
	const active = { ...worker, status: "running", output: "初稿" };
	show(chat, [active]);
	assert.equal(feed().querySelectorAll("[data-entry]").length, 100);
	page.rendered("Answer");
	show(chat, [{ ...active, output: "终稿" }]);
	assert.equal(page.rendered("Answer").length, 1);
	assert.match(feed().textContent, /回复 0/);
	assert.match(feed().textContent, /回复 99.*终稿/);
});

it("keeps legacy errors and durations live even without chat", () => {
	const chat: ChatEntry[] = [];
	show(chat, [{ ...worker, status: "failed", error: "第一次" }]);
	show(chat, [{ ...worker, status: "failed", error: "第二次", durationMs: 1020 }]);
	assert.match(feed().textContent, /1.02 秒.*第二次/);
	assert.doesNotMatch(feed().textContent, /第一次/);
});

it("does not reread a completed worker's report during the lead's review stream", () => {
	let reads = 0;
	const chat = history(1).slice(0, 3);
	chat[2] = {
		...chat[2],
		get text() {
			reads++;
			return report;
		},
	};
	show(chat);
	reads = 0;
	for (let i = 0; i < 10; i++) show(chat, [{ ...lead, output: `审阅中 ${i}` }, worker]);
	assert.equal(reads, 0);
});

it("uses the last call and result of the right turn when the selected worker is privately active", () => {
	const call = { memberId: "b", harness: "pi", model: "", phase: "work", tokens: 40, estimated: false, ok: true };
	const chat = [{ ...history(1)[0], calls: [call, { ...call, ok: false }] }, direct[0]];
	const active = [lead, { ...worker, status: "running" }];
	show(chat, active);
	const status = () => within(rail()).getByLabelText("查看 测试 的会话").querySelector("[data-state]")?.textContent;
	assert.equal(status(), "失败");
	show(chat, active, "b");
	assert.equal(status(), "处理中");
	show([...chat, direct[1]], [lead, worker], "b", false);
	assert.equal(status(), "已回复");
	show([...chat, direct[1]], [lead, worker], "", false);
	assert.equal(status(), "失败");
});

it("respects a manual scroll away from the bottom during a long flat stream", async () => {
	const chat = history(2);
	const active = { ...worker, status: "running", output: "开始" };
	show(chat, [active]);
	const viewport = feed().firstElementChild as HTMLElement;
	Object.defineProperties(viewport, { scrollHeight: { value: 5000 }, clientHeight: { value: 500 } });
	viewport.scrollTop = 40;
	viewport.dispatchEvent(new Event("scroll"));
	const jump = await page.screen.findByLabelText("回到最新消息");
	show(chat, [{ ...active, output: "继续" }]);
	assert.equal(viewport.scrollTop, 40);
	await page.user.click(jump);
	assert.equal(viewport.scrollTop, 5000);
});

it("keeps the jump callback current even with memoized activity and opaque IDs", async () => {
	const chat = history(1);
	chat[3] = { ...chat[3], id: 's:1 [附]"' };
	const clicked: string[] = [];
	show(chat, [lead, worker], "", false, () => clicked.push("old"));
	show(chat, [lead, worker], "", false, (id) => clicked.push(id));
	await page.user.click(recent()[0]);
	assert.deepEqual(clicked, [chat[3].id]);
});

it("shows the specific dispatch before a worker reply and while running, not other assignments or DMs", () => {
	const work = "对比局部修改耗时";
	const question = "它最大的潜力是什么？";
	const chat = [
		entry("u", "user", "", question),
		entry(
			"p",
			"plan",
			"a",
			JSON.stringify({
				assignments: [
					{ member: 2, task: work },
					{ member: 3, task: "其他组任务" },
				],
			}),
		),
	];
	show(chat, [lead, { ...worker, status: "running" }], "b");
	assert.match(within(feed()).getByLabelText("编排者派工").textContent ?? "", /对比局部修改耗时/);
	assert.ok(!feed().textContent?.includes("其他组任务"));
	show(
		[
			...chat,
			{ ...entry("m", "member", "b", "已有结论"), assignment: "实际派工一" },
			entry("p2", "plan", "a", "{}"),
			{ ...entry("m2", "member", "b", "新证据"), assignment: "实际补证二" },
			entry("dm", "user", "b", "个人追问"),
			entry("ans", "member", "b", "个人回复"),
		],
		[lead, worker],
		"b",
		false,
	);
	assert.deepEqual(
		within(feed())
			.getAllByLabelText("编排者派工")
			.map((el) => el.querySelector("div")?.textContent),
		["实际派工一", "实际补证二"],
	);
	assert.equal(feed().querySelector("details")?.open, false);
	assert.ok(feed().textContent?.includes(question));
	assert.ok(feed().textContent?.includes("个人追问"));
});
it("the lead and workers have independent real activity, fixed topics and no estimated percentage", () => {
	const since = Date.now() - 8400;
	const draft = "SECRET_TOOL_OUTPUT";
	const chat = history(1);
	const busy = { ...lead, activity: { kind: "think" as const, since, tools: 0 }, output: draft };
	show(chat.slice(0, 1), [busy, worker]);
	const canvas = () => within(feed()).getByLabelText("协作流程");
	const bars = () => within(canvas()).queryAllByRole("progressbar");
	assert.equal(bars().length, 1);
	assert.equal(bars()[0].getAttribute("aria-valuetext"), "分析需求");
	const working = {
		...worker,
		status: "running",
		output: draft,
		activity: { kind: "search" as const, since, tools: 1 },
	};
	const jobs = chat.slice(0, 2);
	show(jobs, [{ ...lead, status: "done" }, working]);
	const topic = within(canvas()).getByText(task);
	assert.equal(bars().length, 1);
	assert.ok(!bars()[0].hasAttribute("aria-valuenow"));
	assert.match(canvas().textContent ?? "", /检索资料/);
	show(jobs, [
		{ ...lead, status: "done" },
		{ ...working, activity: { kind: "read", since, tools: 2 } },
	]);
	assert.equal(topic, within(canvas()).getByText(task));
	assert.match(bars()[0].getAttribute("aria-valuetext") ?? "", /读取资料/);
	assert.doesNotMatch(canvas().textContent ?? "", /SECRET/);
	show(chat.slice(0, 3), [busy, worker]);
	assert.equal(bars().length, 1);
	assert.equal(bars()[0].getAttribute("aria-valuetext"), "核对证据");
	show(chat, [{ ...lead, status: "done" }, worker], "", false);
	assert.equal(bars().length, 0);
});
