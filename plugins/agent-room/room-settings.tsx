import { Dropdown } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import type { RoomMember } from "./contract.ts";
import { HARNESS_INFO, type ModelOption } from "./models.ts";
import { Avatar, memberLabel, modelName } from "./room-shared.tsx";
import s from "./settings.module.css";

const harnesses = HARNESS_INFO.map(({ id, title }) => ({ value: id, label: title }));
const paths = {
	folder: "M3 6h7l2 2h9v11H3z",
	add: "M5 12h14M12 5v14",
	arrow: "m9 6 6 6-6 6",
	remove: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
};
function Icon({ name }: { name: keyof typeof paths }) {
	return (
		<svg
			aria-hidden="true"
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.65"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={paths[name]} />
		</svg>
	);
}

function Pick({
	label,
	options,
	value,
	disabled,
	choose,
}: {
	label: string;
	options: readonly ModelOption[];
	value: string;
	disabled: boolean;
	choose: (value: string) => void;
}) {
	const selected = options.find((option) => option.value === value)?.label ?? value;
	return (
		<div className={s.field}>
			{label}
			<Dropdown.Root<string>
				items={options}
				value={value}
				disabled={disabled}
				onValueChange={(v) => {
					if (v !== null && v !== value) choose(v);
				}}
			>
				<Dropdown.Trigger className={s.control} aria-label={label} title={selected}>
					<Dropdown.Value>{selected.replace("环境路由：", "")}</Dropdown.Value>
					<Dropdown.Icon />
				</Dropdown.Trigger>
				<Dropdown.Portal>
					<Dropdown.Positioner className={s.menu}>
						<Dropdown.Popup>
							<Dropdown.List>
								{options.map((option) => (
									<Dropdown.Item key={option.value} value={option.value}>
										<Dropdown.ItemText>{option.label}</Dropdown.ItemText>
										<Dropdown.ItemIndicator />
									</Dropdown.Item>
								))}
							</Dropdown.List>
						</Dropdown.Popup>
					</Dropdown.Positioner>
				</Dropdown.Portal>
			</Dropdown.Root>
		</div>
	);
}

function MemberFields({
	member,
	disabled,
	update,
}: {
	member: RoomMember;
	disabled: boolean;
	update: (patch: Partial<RoomMember>) => void;
}) {
	const models = HARNESS_INFO.find((h) => h.id === member.harness)?.models ?? [];
	return (
		<div className={s.fields}>
			<div className={s.pickers}>
				<Pick
					label="执行器"
					options={harnesses}
					value={member.harness}
					disabled={disabled}
					choose={(harness) => update({ harness, model: "" })}
				/>
				<Pick
					key={member.harness}
					label="模型"
					options={models}
					value={member.model}
					disabled={disabled}
					choose={(model) => update({ model })}
				/>
			</div>
			<label className={s.field}>
				角色
				<input
					className={s.control}
					disabled={disabled}
					value={member.role}
					placeholder="例如：审查者"
					onChange={(e) => update({ role: e.currentTarget.value })}
				/>
			</label>
			<label className={s.field}>
				补充指令
				<textarea
					className={s.control}
					rows={2}
					disabled={disabled}
					value={member.instruction}
					placeholder="这位成员需要重点关注什么？"
					onChange={(e) => update({ instruction: e.currentTarget.value })}
				/>
			</label>
			<div className={s.permission}>
				<button
					type="button"
					role="switch"
					aria-checked={member.write}
					className={s.toggle}
					disabled={disabled}
					onClick={() => update({ write: !member.write })}
				>
					允许写入
				</button>
				<span>{member.write ? "可修改文件、执行命令" : "仅调研和评审"}</span>
			</div>
		</div>
	);
}

export function RoomSettings({
	browse,
	members,
	cwd,
	disabled,
	change,
	add,
}: {
	browse: () => void;
	members: readonly RoomMember[];
	cwd: string;
	disabled: boolean;
	change: (patch: { members?: RoomMember[]; cwd?: string }) => void;
	add: () => void;
}) {
	// Follow the newest member until the user picks a row (null collapses all rows).
	const [picked, setPicked] = useState<string | null>();
	const openId = picked === undefined ? members.at(-1)?.id : picked;
	const openRow = useRef<HTMLElement>(null);
	const previous = useRef(openId);
	useEffect(() => {
		if (previous.current !== openId) openRow.current?.scrollIntoView?.({ block: "nearest" });
		previous.current = openId;
	}, [openId]);
	function edit(member: RoomMember, patch: Partial<RoomMember>) {
		change({
			members: members.map((m) => {
				if (m.id === member.id) return { ...m, ...patch };
				return patch.lead && m.lead ? { ...m, lead: false } : m;
			}),
		});
	}
	return (
		<div className={s.settings}>
			<div className={s.directory}>
				工作目录
				<span>
					<button
						className={s.folderIcon}
						type="button"
						aria-label="选择文件夹"
						title="选择文件夹"
						disabled={disabled}
						onClick={browse}
					>
						<Icon name="folder" />
					</button>
					<input
						className={s.control}
						disabled={disabled}
						value={cwd}
						spellCheck={false}
						aria-label="工作目录"
						placeholder="输入路径或浏览文件夹"
						onChange={(e) => change({ cwd: e.currentTarget.value })}
					/>
					<button type="button" className={s.browse} disabled={disabled} onClick={browse}>
						浏览
					</button>
				</span>
			</div>
			<p>所有成员默认在这个目录工作。</p>
			<div className={s.heading}>
				<h3>成员</h3>
				<span>{members.length}</span>
				<button
					type="button"
					aria-label="+ 添加成员"
					className={s.add}
					disabled={disabled}
					onClick={() => {
						setPicked(undefined);
						add();
					}}
				>
					<Icon name="add" />
					添加成员
				</button>
			</div>
			{members.length === 0 ? (
				<p>还没有成员</p>
			) : (
				<>
					<p>编排者负责拆解任务、只给需要的成员派活、审阅并汇总最终结论（不选则默认第一位成员）。</p>
					<div className={s.list}>
						{members.map((member, index) => {
							const name = memberLabel(member, index + 1);
							const harness = HARNESS_INFO.find((h) => h.id === member.harness)?.title ?? member.harness;
							const detail = `${harness} · ${modelName(member)}`;
							const open = member.id === openId;
							return (
								<section key={member.id} ref={open ? openRow : null} aria-label={name} className={s.member}>
									<div className={s.row}>
										<button
											type="button"
											className={s.summary}
											aria-expanded={open}
											onClick={() => setPicked(open ? null : member.id)}
										>
											<Icon name="arrow" />
											<Avatar member={member} number={index + 1} size={26} />
											<span className={s.identity}>
												<span>
													<b title={name}>{name}</b>
													{member.write ? "可写" : "只读"}
												</span>
												<span>
													<span title={detail}>{detail}</span>
													{Number.isFinite(member.tokens) && member.tokens > 0 && (
														<span>· ≈{member.tokens} tokens</span>
													)}
												</span>
											</span>
										</button>
										<button
											type="button"
											role="switch"
											className={s.toggle}
											aria-label="编排者（主持）"
											aria-checked={member.lead === true}
											disabled={disabled}
											onClick={() => edit(member, { lead: !member.lead })}
										>
											编排者
										</button>
										{!disabled && (
											<button
												type="button"
												className={s.remove}
												aria-label="移除"
												title={`移除 ${name}`}
												onClick={() => change({ members: members.filter((m) => m.id !== member.id) })}
											>
												<Icon name="remove" />
											</button>
										)}
									</div>
									{open && (
										<MemberFields
											member={member}
											disabled={disabled}
											update={(patch) => edit(member, patch)}
										/>
									)}
								</section>
							);
						})}
					</div>
					{members.some((m) => m.write) && (
						<p className={s.warning}>可写成员能执行命令、修改文件，请避免让多个成员同时改同一批文件。</p>
					)}
					<p>只读模式依赖执行器自身的权限设置，不提供额外的沙箱隔离。</p>
				</>
			)}
		</div>
	);
}
