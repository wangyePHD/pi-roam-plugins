import { piCliThemesPlugin } from "./plugin.ts";

const en = {
	title: "Pi CLI themes",
	description: "The ten Pi CLI themes (five dark, five light) for Pi Roam's interface and terminal.",
	themes: "Color theme",
	none: "Off · use Pi Roam's own colors",
	noneHint: "Selecting Off restores the colors of Pi Roam and Theme & fonts.",
	dark: "Dark",
	light: "Light",
	note: "From ~/.pi/agent/themes. Choosing a theme overrides Pi Roam's colors everywhere, including the terminal.",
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
		note: "来源：~/.pi/agent/themes。选中主题后会覆盖 Pi Roam 各处的配色，包括终端。",
	},
	"zh-Hant": {
		title: "Pi CLI 主題",
		description: "從 Pi CLI 遷移的十套主題（五套深色、五套淺色），套用於 Pi Roam 介面與終端機。",
		themes: "配色主題",
		none: "關閉 · 使用 Pi Roam 自帶配色",
		noneHint: "選擇關閉後恢復 Pi Roam 和「主題與字型」的配色。",
		dark: "深色",
		light: "淺色",
		note: "來源：~/.pi/agent/themes。選取主題後會覆蓋 Pi Roam 各處的配色，包括終端機。",
	},
} satisfies Record<string, typeof en>;

export const messages = piCliThemesPlugin.messages(catalogs);
