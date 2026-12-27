import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useState } from "react";
import type { Target } from "./contract.ts";
import s from "./model.module.css";

function key(choice: ModelChoice | null | undefined) {
	return choice ? JSON.stringify([choice.provider, choice.model, choice.thinking]) : "";
}
// The actual main conversation, not a copy of the project default or an independent provider.
export function useHubModel(hub: Target) {
	const own = useHeld(ConversationChoice, { session: hub.id, conversation: hub.main }, ["model"]);
	const offered = useSessionModels(hub.id, "own");
	const agent = useSessionAgent(hub.id, ["conversations"]);
	const held = agent.kind === "ready" ? agent.held : undefined;
	const configure = held?.can.configure;
	const action = useAction(held);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const saved = own.kind === "ready" ? own.held.data.model : undefined;
	const run = held?.data.conversations.rows.find((r) => r.conversation === hub.main)?.run;
	const notice = useModelNotice(models, saved);
	const [change, setChange] = useState<{ main: Target["main"]; to: ModelChoice }>();
	const [warning, warn] = useState("");
	const pending = change?.main === hub.main ? change.to : undefined;
	const confirmed = key(saved);
	useEffect(() => {
		if (!pending) return;
		if (confirmed === key(pending)) {
			setChange(undefined);
			warn("");
			return;
		}
		const timer = setTimeout(() => {
			setChange(undefined);
			warn("模型变更尚未确认，请检查当前模型后再发送。");
		}, 15000);
		return () => clearTimeout(timer);
	}, [confirmed, pending]);
	const saving = action.pending || !!pending;
	function choose(next: ModelChoice) {
		if (!configure || saving || key(next) === confirmed) return;
		warn("");
		setChange({ main: hub.main, to: next });
		void action
			.run((ctx) => configure.setModel({ conversation: hub.main, model: next }, ctx))
			.then((result) => {
				if (result.kind !== "done") setChange(undefined);
			});
	}
	function blocked() {
		if (own.kind === "failed") return own.error;
		if (own.kind === "unavailable") return "无法读取主对话模型。";
		if (offered.kind === "failed") return offered.error;
		if (offered.kind === "unavailable") return offered.why;
		if (agent.kind === "failed") return agent.error;
		if (agent.kind === "unavailable") return "无权读取总控设置。";
		if (saved === undefined || !models || !held) return "正在读取总控模型…";
		if (saving) return "正在切换模型…";
		if (notice) return notice;
		if (!saved) return configure ? "请先选择总控模型，再发送消息。" : "尚未设置模型，请联系有配置权限的用户。";
		if (!held.can.send) return "没有向总控会话发送消息的权限。";
		return undefined;
	}
	const problem = blocked();
	const picker = (
		<div
			className={s.picker}
			data-hub-model=""
			data-model-id={saved?.model}
			data-model-provider={saved?.provider}
			aria-busy={saving}
		>
			<span className={s.label}>总控模型</span>
			<ModelPicker
				variant="ghost"
				value={pending ?? saved ?? null}
				models={saved === undefined ? undefined : models}
				addProvidersAt={hub.id}
				onChange={configure && !saving ? choose : undefined}
			/>
		</div>
	);
	return { picker, problem, error: action.error || warning, run, confirmed, model: saved };
}

export function StopMain({ hub }: { hub: Target }) {
	const h = useHeld(AgentConversation, { session: hub.id, conversation: hub.main }, []);
	const held = h.kind === "ready" ? h.held : undefined;
	const stop = held?.can.stop;
	const { run, pending, error } = useAction(held);
	const [confirm, ask] = useState(false);
	if (!stop) return null;
	return (
		<>
			<button type="button" className={s.cancel} onClick={() => ask(!confirm)}>
				{confirm ? "取消" : "停止…"}
			</button>
			{confirm && (
				<button
					className={s.cancel}
					type="button"
					disabled={pending}
					onClick={() => {
						void run((ctx) => stop.abort(ctx));
						ask(false);
					}}
				>
					确认停止主对话
				</button>
			)}
			{error && <span role="alert">{error}</span>}
		</>
	);
}
