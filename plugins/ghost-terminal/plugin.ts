import { int } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
export const p = plugin("tswy.ghost-terminal");
export const font = p.pageSlot<number>("size", {
	initial: 14,
	stored: { version: 1, schema: int({ min: 11, max: 22 }) },
});
export const words = p.messages(
	{
		en: {
			smaller: "Smaller terminal text",
			larger: "Larger terminal text",
			reset: "Reset text to 14 px",
			split: "Split right · show a second terminal",
			join: "Close split · keep both shells running",
			more: "Use + to open a second terminal first",
			divider: "Resize split · double-click to balance",
			right: "Right terminal",
		},
		"zh-Hans": {
			smaller: "缩小终端字号",
			larger: "放大终端字号",
			reset: "恢复 14 px",
			split: "左右分屏 · 显示另一终端",
			join: "收起分屏 · 保留终端进程",
			more: "先点 + 新建第二个终端",
			divider: "拖动调整分屏，双击等分",
			right: "右侧终端",
		},
		"zh-Hant": {
			smaller: "縮小終端字級",
			larger: "放大終端字級",
			reset: "還原 14 px",
			split: "左右分割 · 顯示另一終端",
			join: "收起分割 · 保留終端程序",
			more: "請先按 + 新增第二個終端",
			divider: "拖曳調整分割，按兩下等分",
			right: "右側終端",
		},
	},
	"tools",
);
