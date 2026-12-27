import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { GroupIcon, SheetFrame, useAction, useHeld, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { RailAction, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { firstOffered, ModelPicker, useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState } from "react";
import { controller } from "./mark.ts";
import { messages, p } from "./plugin.ts";
import s from "./project.module.css";

type ProjectTarget = { id: WorkspaceId; name: string };
let show: ((target: ProjectTarget) => void) | undefined;
function isProject(row: RailRow) {
	return row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present";
}
export function ProjectButton({ row }: { row: RailRow }) {
	if (!isProject(row)) return null;
	return (
		<button
			type="button"
			aria-label={`新建总控会话 · ${row.name}`}
			className={s.quick}
			title="新建总控会话"
			data-new-controller={row.workspace}
			onClick={(event) => {
				event.stopPropagation();
				show?.({ id: row.workspace, name: row.name });
			}}
		>
			＋ 总控
		</button>
	);
}
export const projectAction: RailAction = {
	id: p.id("new-controller"),
	title: messages.message("create"),
	icon: GroupIcon,
	order: 21,
	appliesTo: isProject,
	run: async (row) => {
		if (isProject(row)) setTimeout(() => show?.({ id: row.workspace, name: row.name }), 0);
	},
};
export function CreateHost() {
	const [target, set] = useState<ProjectTarget>();
	useEffect(() => {
		show = set;
		return () => {
			if (show === set) show = undefined;
		};
	}, []);
	return target ? <NewSession key={target.id} project={target} close={() => set(undefined)} /> : null;
}
function NewSession({ project, close }: { project: ProjectTarget; close: () => void }) {
	const h = useWorkspace(project.id, ["info", "makes", "children"]);
	const offered = useSessionModels(project.id, "new");
	const nearest = useNearestDefaults(project.id);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [picked, pick] = useState<ModelChoice>();
	const choice = picked ?? (nearest.kind === "ready" ? nearest.defaults?.model : undefined) ?? firstOffered(models);
	const problem = useModelNotice(models, choice);
	const choosing = nearest.kind === "loading" || offered.kind === "loading";
	const marks = useHeld(MyMarks, {}, []);
	const writer = marks.kind === "ready" ? marks.held.plain : undefined;
	const w = h.kind === "ready" ? h.held : undefined;
	const { sheet, open } = useDialog(close);
	const action = useAction(w);
	const links = useLinks();
	const [name, setName] = useState("🎯 总控");
	const [made, setMade] = useState<WorkspaceId>();
	const created = useRef<WorkspaceId>(undefined);
	const info = w?.data.info;
	const allowed =
		!!w?.can.make && info?.present && info.kind === Project.name && w.data.makes.includes(SessionWorkspace.name);
	const existing =
		w?.data.children.rows.filter(
			(row) =>
				row.kind === SessionWorkspace.name &&
				row.presence.kind === "present" &&
				row.presence.marks[controller.name] === true,
		) ?? [];
	function enter(workspace: WorkspaceId) {
		sheet.close();
		links.open({ kind: "workspace", workspace });
	}
	function create() {
		const make = w?.can.make;
		if (
			!allowed ||
			!make ||
			!writer ||
			!name.trim() ||
			action.pending ||
			choosing ||
			(!!problem && !!choice && !made)
		)
			return;
		void action
			.run(async (ctx) => {
				if (!created.current) {
					const result = await make.makeWorkspace(
						{
							kind: SessionWorkspace.name,
							name: name.trim(),
							input: { nameFromFirstMessage: false, ...(choice ? { model: choice } : {}) },
						},
						ctx,
					);
					created.current = result.workspace;
					setMade(result.workspace);
				}
				const workspace = created.current;
				await writer.set({ workspace, row: workspace, mark: controller.name, value: true }, ctx);
				return workspace;
			})
			.then((result) => {
				if (result.kind === "done") enter(result.value);
			});
	}
	if (!open) return null;
	const waiting = h.kind === "loading" || marks.kind === "loading";
	return (
		<SheetFrame
			title="新建总控会话"
			onClose={() => {
				if (!action.pending) sheet.close();
			}}
		>
			<form
				data-hub-create=""
				className={s.dialog}
				onSubmit={(event) => {
					event.preventDefault();
					create();
				}}
			>
				<div className={s.hint}>项目 · {info?.name ?? project.name}</div>
				<label className={s.label}>
					会话名称
					<input
						maxLength={100}
						data-hub-name=""
						value={name}
						disabled={!!made || action.pending}
						onChange={(event) => setName(event.target.value)}
					/>
				</label>
				<div className={s.label} data-hub-new-model="">
					总控模型
					<ModelPicker
						models={models}
						value={choice}
						onChange={made || action.pending ? undefined : pick}
						addProvidersAt={project.id}
					/>
				</div>
				<div className={s.hint}>
					{choosing
						? "正在读取项目模型…"
						: (problem ??
							(choice
								? "本会话和智能总控共用此模型。直接派发使用各目标自己的模型。"
								: "未选择模型时只能直接派发，可稍后在总控里选择。"))}
				</div>
				{existing.length > 0 && !made && (
					<div className={s.existing}>
						已有总控 · 点击打开
						{existing.map((r) => (
							<button
								key={r.workspace}
								type="button"
								onClick={() => enter(r.workspace)}
								disabled={action.pending}
							>
								{r.name}
							</button>
						))}
					</div>
				)}
				{waiting ? (
					<p>读取项目…</p>
				) : !allowed || !writer ? (
					<p role="alert">没有在这个项目创建会话的权限，或项目已不可用。</p>
				) : null}
				{action.error && (
					<p role="alert">
						{made ? "会话已创建，总控标记保存失败，请重试。" : ""}
						{action.error}
					</p>
				)}
				<div className={s.buttons}>
					<button type="button" onClick={() => sheet.close()} disabled={action.pending}>
						取消
					</button>
					<button
						className={s.primary}
						data-hub-create-submit=""
						type="submit"
						disabled={
							!allowed ||
							!writer ||
							action.pending ||
							!name.trim() ||
							choosing ||
							(!!problem && !!choice && !made)
						}
					>
						{action.pending ? "创建中…" : made ? "重试标记" : "创建并打开"}
					</button>
				</div>
			</form>
		</SheetFrame>
	);
}
