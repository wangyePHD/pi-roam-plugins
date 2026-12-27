import { arr, obj, SessionId, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { Group, Job, Mode } from "./contract.ts";
export const p = plugin("wangye.session-hub");
export const messages = p.messages(
	{
		en: {
			directory: "Project sessions (snapshot)",
			back: "Return to Session Hub",
			create: "New controller session",
			title: "Session Hub",
			open: "Open Session Hub",
		},
		"zh-Hans": {
			directory: "项目会话快照",
			back: "返回总控",
			create: "新建总控会话",
			title: "会话总控",
			open: "Session Hub · 会话总控",
		},
		"zh-Hant": {
			directory: "專案對話快照",
			back: "返回總控",
			create: "新增總控會話",
			title: "會話總控",
			open: "Session Hub · 會話總控",
		},
	},
	"ui",
);
export const Groups = p.pageSlot<Group[]>("groups", {
	initial: [],
	stored: {
		version: 1,
		schema: arr(obj({ name: str({ min: 1, max: 32 }), ids: arr(SessionId, { min: 1, max: 16 }) }), { max: 24 }),
	},
});
// No task/answer content goes to disk or into the controller transcript in direct mode.
export const Jobs = p.pageSlot<Job[]>("jobs", { initial: [] });
export const Draft = p.pageSlot<string>("draft", { initial: "" });

// Same lifetime and per-person, per-project scope as the draft. No refresh replay.
export const ModeSlot = p.pageSlot<Mode>("mode", { initial: "direct" });
export const Selected = p.pageSlot<SessionId[]>("selected", { initial: [] });
