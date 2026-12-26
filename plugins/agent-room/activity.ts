// Only event categories cross into the public workflow, never tool arguments or model text.
export const activities = [
	"start",
	"think",
	"compose",
	"search",
	"read",
	"edit",
	"shell",
	"tool",
	"result",
	"retry",
] as const;
export type Activity = (typeof activities)[number];
export function toolActivity(tool: string): Activity {
	const name = tool.toLowerCase().split(/__|\./).at(-1) ?? "";
	if (/search|grep|find|lookup/.test(name)) return "search";
	if (/read|fetch|open_url|view_file|list_dir/.test(name) || name === "ls") return "read";
	if (/edit|write|patch|file_change/.test(name)) return "edit";
	if (/bash|shell|command_execution|terminal|exec_command/.test(name)) return "shell";
	return "tool";
}
