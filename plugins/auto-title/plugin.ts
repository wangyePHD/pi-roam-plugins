import {
	admin,
	bool,
	method,
	obj,
	oneOf,
	plugin,
	Server,
	Session,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
export const p = plugin("tswy.auto-title");
const en = {
	title: "Auto titles",
	view: "View auto title settings",
	again: "Regenerate title locally",
	generating: "Generating title…",
	updated: "Title updated",
	same: "Same title · no change",
	close: "Close",
	failed: "No eligible conversation, or the title or permissions changed.",
	owners: "Only Pi owners can change these settings.",
	loading: "Loading settings…",
	enable: "Name sessions after the first substantive reply",
	updates: "Update titles on explicit topic changes",
	mode: "Title generation",
	local: "Local extraction · no model calls",
	cheap: "Same provider · prefer lower known prices",
	custom: "Same provider · specific model",
	id: "Model ID",
	hint: "Model ID without the provider prefix",
	note: "These settings apply globally. Model modes send excerpts from the question and reply to the session’s provider and may incur charges. If unavailable, local extraction is used. Renaming stops updates. The context menu always regenerates locally.",
	save: "Save settings",
	saved: "Saved",
};
const catalogs = {
	en,
	"zh-Hans": {
		title: "自动标题",
		view: "查看自动标题设置",
		again: "重新生成标题（本地）",
		generating: "正在生成标题…",
		updated: "标题已更新",
		same: "生成结果与原标题相同，未更改",
		close: "关闭",
		failed: "没有可命名的有效对话，或标题、权限已变化。",
		owners: "仅 Pi 所有者可配置。",
		loading: "读取设置…",
		enable: "首次有效答复后自动命名",
		updates: "明确切换话题时更新",
		mode: "生成方式",
		local: "本地提取 · 不调用模型",
		cheap: "同供应商 · 已知低价优先",
		custom: "同供应商 · 指定模型",
		id: "模型 ID",
		hint: "仅模型 ID，不带供应商前缀",
		note: "全局设置。模型模式会将本轮问题及答复节选交给当前会话的同一供应商，可能产生费用。不可用时回退本地。手动改名后停止自动更新；右键重新生成始终使用本地提取。",
		save: "保存设置",
		saved: "已保存",
	},
	"zh-Hant": {
		title: "自動標題",
		view: "查看自動標題設定",
		again: "重新產生標題（本機）",
		generating: "正在產生標題…",
		updated: "標題已更新",
		same: "產生結果與原標題相同，未變更",
		close: "關閉",
		failed: "沒有可命名的有效對話，或標題、權限已變更。",
		owners: "僅 Pi 擁有者可設定。",
		loading: "讀取設定中…",
		enable: "首次有效回覆後自動命名",
		updates: "明確切換話題時更新",
		mode: "產生方式",
		local: "本機擷取 · 不呼叫模型",
		cheap: "同一供應商 · 優先選擇已知低價模型",
		custom: "同一供應商 · 指定模型",
		id: "模型 ID",
		hint: "只填模型 ID，不含供應商前綴",
		note: "全域設定。模型模式會將本輪問題和回覆節錄傳送給目前對話的同一供應商，可能產生費用。無法使用時改用本機擷取。手動改名後停止自動更新；右鍵重新產生標題一律使用本機擷取。",
		save: "儲存設定",
		saved: "已儲存",
	},
} satisfies Record<string, typeof en>;
export const messages = p.messages(catalogs);
export const Settings = p.thing("settings", {
	version: 1,
	seed: { name: "自动标题", input: {} },
	input: obj({}),
	ticks: { view: { label: messages.message("view"), for: "people", atLeast: admin, gives: [] } },
});
export const Config = obj({
	enabled: bool(),
	updates: bool(),
	mode: oneOf("local", "cheap", "custom"),
	model: str({ max: 160 }),
});
export type Config = Static<typeof Config>;
export const defaults: Config = { enabled: true, updates: true, mode: "local", model: "" };
const read = method(obj({}), Config);
export const Board = p.remote("board", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { read, save: method(Config, Config) },
});
export const Policy = p.remote("policy", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { read },
});
const params = { session: SessionId };
const regenerate = method(obj({}), obj({ name: str({ max: 200 }), changed: bool() }));
export const Manual = p.remote("manual", {
	version: 2,
	params,
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { regenerate },
});
export const Request = p.remote("request", {
	version: 2,
	params,
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { regenerate },
});
