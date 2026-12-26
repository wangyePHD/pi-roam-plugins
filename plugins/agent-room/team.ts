import { invalid } from "@earendil-works/pi-roam/v1";
import type { RoomMember, TeamInput } from "./contract.ts";

function folder(value?: string) {
	const path = value?.trim() ?? "";
	if (path && (!path.startsWith("/") || path.includes("\0"))) throw invalid("args", "工作目录请使用本机绝对路径");
	return path;
}

/** Normalize on both sides of creation. The manual + button still makes an empty room. */
export function buildTeam(input: TeamInput) {
	const team = input.members ?? [];
	const defaultHarness = input.defaultHarness ?? "pi";
	const defaultModel = input.defaultModel?.trim() ?? (defaultHarness === "pi" ? "openai-codex/gpt-6.3-astra" : "");
	const leaders = team.filter((m) => m.lead);
	if (leaders.length > 1) throw invalid("args", "只能指定一名编排者");
	const members = team.map((m, i): RoomMember => {
		const role = m.role.trim();
		if (!role) throw invalid("args", "成员角色不能为空");
		const harness = m.harness ?? defaultHarness;
		const model = m.model?.trim() ?? (harness === defaultHarness ? defaultModel : "");
		if (model.startsWith("-") || /[\0\n\r]/.test(model)) throw invalid("args", "模型名称无效");
		const cwd = folder(m.cwd);
		return {
			id: crypto.randomUUID(),
			role,
			harness,
			model,
			instruction: m.instruction?.trim() ?? "",
			lead: leaders.length ? m.lead === true : i === 0,
			write: m.write === true,
			...(cwd ? { cwd } : {}),
			status: "queued",
			output: "",
			error: "",
			durationMs: 0,
			costUsd: 0,
			tokens: 0,
		};
	});
	return { members, task: input.task ?? "", cwd: folder(input.cwd) };
}
