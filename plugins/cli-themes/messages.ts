import { piCliThemesPlugin } from "./plugin.ts";

const en = {
	title: "Pi CLI themes",
	description: "The ten Pi CLI themes (five dark, five light) for Pi Roam's interface and terminal.",
	themes: "Color theme",
	none: "Off · use Pi Roam's own colors",
	noneHint: "Selecting Off restores the colors of Pi Roam and Theme & fonts.",
	dark: "Dark",
	light: "Light",
	note: "Hover to preview. Select to apply to this Pi’s workspace and terminals. Off restores your original colours.",
};

export const catalogs = {
	en,
	"zh-Hans": {
		title: "Pi CLI 主题",
		description: "从 Pi CLI 迁移的十套主题（五套深色、五套浅色），作用于 Pi Roam 界面与终端。",
		themes: "配色主题",
		none: "关闭 · 使用 Pi Roam 自带配色",
		noneHint: "选择关闭后恢复 Pi Roam 和「主题与字体」的配色。",
		dark: "深色",
		light: "浅色",
		note: "悬停预览，点击后应用到工作区和终端。关闭后恢复原有配色。",
	},
	"zh-Hant": {
		title: "Pi CLI 主題",
		description: "從 Pi CLI 遷移的十套主題（五套深色、五套淺色），套用於 Pi Roam 介面與終端機。",
		themes: "配色主題",
		none: "關閉 · 使用 Pi Roam 自帶配色",
		noneHint: "選擇關閉後恢復 Pi Roam 和「主題與字型」的配色。",
		dark: "深色",
		light: "淺色",
		note: "停留預覽，點選後套用至工作區與終端機。關閉後還原原有配色。",
	},
} satisfies Record<string, typeof en>;

export const messages = piCliThemesPlugin.messages(catalogs);
