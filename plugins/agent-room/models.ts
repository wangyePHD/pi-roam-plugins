// What the member cards offer: each harness's display name and the models it can be asked for. `value: ""` is the
// harness's own default. Only types come from runner.ts, so a page importing this never pulls the server's code in.
import type { HarnessId } from "./runner.ts";

export interface ModelOption {
	value: string;
	label: string;
}

export interface HarnessInfo {
	id: HarnessId;
	title: string;
	models: ModelOption[];
}

export const HARNESS_INFO: HarnessInfo[] = [
	{
		id: "claude",
		title: "Claude Code",
		models: [
			{ value: "", label: "默认（环境路由：deepseek-flash[1m]）" },
			{ value: "deepseek-flash", label: "deepseek-flash" },
			{ value: "deepseek-v4-pro", label: "deepseek-v4-pro" },
		],
	},
	{
		id: "codex",
		title: "Codex",
		models: [
			{ value: "", label: "默认（gpt-6.3-astra）" },
			{ value: "gpt-6.3-astra", label: "gpt-6.3-astra" },
			{ value: "gpt-6.2-sol", label: "gpt-6.2-sol" },
			{ value: "gpt-6.1-terra", label: "gpt-6.1-terra" },
			{ value: "gpt-5.6-luna", label: "gpt-5.6-luna" },
		],
	},
	{
		id: "dsh",
		title: "DeepSeek Harness",
		models: [
			{ value: "", label: "默认（deepseek-flash）" },
			{ value: "deepseek-flash", label: "deepseek-flash" },
			{ value: "deepseek-v4-pro", label: "deepseek-v4-pro" },
		],
	},
	{
		id: "mcode",
		title: "MiniMax Code",
		models: [
			{ value: "", label: "默认（MiniMax-M4）" },
			{ value: "MiniMax-M4", label: "MiniMax-M4" },
			{ value: "MiniMax-M3", label: "MiniMax-M3" },
			{ value: "MiniMax-M3.1-Flash", label: "MiniMax-M3.1-Flash" },
			{ value: "DeepSeek-Flash", label: "DeepSeek-Flash" },
		],
	},
	{
		id: "opencode",
		title: "OpenCode",
		models: [
			{ value: "", label: "默认" },
			{ value: "deepseek/deepseek-flash", label: "deepseek/deepseek-flash" },
			{ value: "deepseek/deepseek-v4-pro", label: "deepseek/deepseek-v4-pro" },
			{ value: "opencode/big-pickle", label: "opencode/big-pickle" },
		],
	},
	{
		id: "pi",
		title: "Pi",
		models: [
			{ value: "", label: "默认" },
			{ value: "deepseek/deepseek-flash", label: "deepseek/deepseek-flash" },
			{ value: "deepseek/deepseek-v4-pro", label: "deepseek/deepseek-v4-pro" },
			{ value: "openai-codex/gpt-6.3-astra", label: "openai-codex/gpt-6.3-astra" },
			{ value: "openai-codex/gpt-6.2-sol", label: "openai-codex/gpt-6.2-sol" },
		],
	},
];
