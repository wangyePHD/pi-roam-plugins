// Personal controls only: never infer exclusivity from a workspace's Private switch.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId, Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	KeyIcon,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import styles from "./access.module.css";
import { type Draft, type Item, type Pending, p, Todos } from "./plugin.ts";

export const accessMessages = p.messages(
	{
		en: {
			title: "Agent access",
			privateList: "Personal tasks",
			review: "Waiting for your approval",
			count: (n: number) => `Agent access · ${n} pending`,
			policy: "Shared or unauthorized sessions can only suggest new tasks. You decide whether to add them.",
			scope: "Only sessions you alone can access may be authorized. The agent can read, add, edit, complete and reopen tasks across all projects. Deletion still requires your approval.",
			risk: "Tool results stay in the session history. If you share it later, others may see them even after you revoke access.",
			here: "Current session",
			grant: "Authorize this session",
			granted: "Authorized sessions",
			revoke: "Revoke",
			add: (n: number) => `Add (${n})`,
			remove: "Delete task",
			reject: "Decline",
			stale: "The task changed or was removed. Decline this outdated request.",
			details: "Details",
			note: "Description",
			context: "Context",
			excerpt: "Excerpt",
			links: "Links",
		},
		"zh-Hans": {
			title: "Agent 访问权限",
			privateList: "个人待办",
			review: "待你确认",
			count: (n: number) => `Agent 访问权限 · ${n} 条待确认`,
			policy: "共享或未授权的会话只能提议新增待办，由你确认后添加。",
			scope: "仅可授权你独享的会话。授权后，Agent 可查看、新增、编辑、完成和重新打开所有项目的待办。删除仍需你确认。",
			risk: "工具结果会保留在会话历史中。即使撤销授权，今后分享会话时，其他人仍可能看到这些内容。",
			here: "当前会话",
			grant: "授权当前会话",
			granted: "已授权会话",
			revoke: "撤销授权",
			add: (n: number) => `确认添加（${n}）`,
			remove: "确认删除",
			reject: "拒绝",
			stale: "待办已变更或移除，请拒绝此过期请求。",
			details: "详情",
			note: "描述",
			context: "上下文",
			excerpt: "摘录",
			links: "链接",
		},
		"zh-Hant": {
			title: "Agent 存取權限",
			privateList: "個人待辦",
			review: "待你確認",
			count: (n: number) => `Agent 存取權限 · ${n} 筆待確認`,
			policy: "共用或未授權的工作階段只能建議新增待辦事項，由你確認後加入。",
			scope: "僅可授權你獨享的工作階段。授權後，Agent 可查看、新增、編輯、完成和重新開啟所有專案的待辦事項。刪除仍需你確認。",
			risk: "工具結果會保留在工作階段的歷程記錄中。即使撤銷授權，日後分享時，其他人仍可能看到這些內容。",
			here: "目前的工作階段",
			grant: "授權目前的工作階段",
			granted: "已授權的工作階段",
			revoke: "撤銷授權",
			add: (n: number) => `確認新增（${n}）`,
			remove: "確認刪除",
			reject: "拒絕",
			stale: "待辦事項已變更或移除，請拒絕此過期請求。",
			details: "詳細資料",
			note: "說明",
			context: "上下文",
			excerpt: "摘錄",
			links: "連結",
		},
	},
	"access",
);
const READ = ["pending", "grants", "list"] as const;
type Personal = Held<typeof Todos, typeof READ>;
type Props = { session?: SessionId | undefined; onRemoved: (item: Item) => void };
export function Access({ session, onRemoved }: Props) {
	return <SessionAccess onRemoved={onRemoved} key={session} session={session} />;
}
function SessionAccess({ session, onRemoved }: Props) {
	const { t } = useMessages(accessMessages);
	const hold = useHeld(Todos, {}, ["pending"]);
	const [open, setOpen] = useState(false);
	if (hold.kind !== "ready") return null;
	const { held } = hold;
	const count = held.data.pending.length;
	const label = count ? t("count", count) : t("title");
	return (
		<>
			<button
				type="button"
				className={styles.trigger}
				aria-label={label}
				title={label}
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				<KeyIcon />
				{count > 0 ? <span>{count}</span> : null}
			</button>
			{open ? (
				<RowSheet line={t("privateList")} Icon={KeyIcon} title={t("title")} onClose={() => setOpen(false)}>
					{() => <Management session={session} onRemoved={onRemoved} />}
				</RowSheet>
			) : null}
		</>
	);
}
function Management({ session, onRemoved }: Props) {
	const { t } = useMessages(accessMessages);
	const hold = useHeld(Todos, {}, READ);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { held } = hold;
	const { pending, grants, list } = held.data;
	return (
		<div className={styles.body}>
			{pending.length > 0 ? (
				<section>
					<strong>{t("review")}</strong>
					{pending.map((request) => (
						<Review onRemoved={onRemoved} key={request.id} request={request} list={list} held={held} />
					))}
				</section>
			) : null}
			<section>
				<p>{t("policy")}</p>
				<p>{t("scope")}</p>
				<p>{t("risk")}</p>
				{session && !grants.includes(session) ? <Grant held={held} session={session} current enable /> : null}
			</section>
			{grants.length > 0 ? (
				<section>
					<strong>{t("granted")}</strong>
					{grants.map((id) => (
						<Grant key={id} held={held} session={id} current={session === id} enable={false} />
					))}
				</section>
			) : null}
		</div>
	);
}
// Keep a revoked or unavailable workspace identifiable by id even if its name is no longer readable.
function SessionName({ session }: { session: SessionId }) {
	const hold = useWorkspace(session, ["info"]);
	const name = hold.kind === "ready" ? hold.held.data.info.name : "";
	return (
		<div className={styles.origin}>
			<bdi>{name}</bdi>
			<small>{session}</small>
		</div>
	);
}
function Grant({
	held,
	session,
	current,
	enable,
}: {
	held: Personal;
	session: SessionId;
	current: boolean;
	enable: boolean;
}) {
	const { t } = useMessages(accessMessages);
	const action = useAction(held.plain);
	return (
		<div className={styles.block}>
			<div className={styles.row}>
				<div>
					{current ? <strong>{t("here")}</strong> : null}
					<SessionName session={session} />
				</div>
				<Button
					hierarchy="secondary"
					pending={action.pending}
					onClick={() => action.run((ctx) => held.plain.grant({ session, enable }, ctx))}
				>
					{enable ? t("grant") : t("revoke")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}
function Review({
	held,
	request,
	list,
	onRemoved,
}: {
	onRemoved: (item: Item) => void;
	held: Personal;
	request: Static<typeof Pending>;
	list: readonly Item[];
}) {
	const { t } = useMessages(accessMessages);
	const action = useAction(held.plain);
	const { id, session, items, remove } = request;
	const target = remove && list.find((item) => item.id === remove.id && item.version === remove.version);
	const decide = async (accept: boolean) => {
		const result = await action.run((ctx) => held.plain.decide({ id, accept }, ctx));
		if (result.kind === "done" && accept && target) onRemoved(target);
	};
	return (
		<div className={styles.block}>
			<SessionName session={session} />
			{remove ? (
				target ? (
					<Preview item={target} />
				) : (
					<p>{t("stale")}</p>
				)
			) : (
				<ol>
					{items.map((item, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: immutable, ordered proposal; drafts have no IDs yet.
						<li key={`${id}:${index}`}>
							<Preview item={item} />
						</li>
					))}
				</ol>
			)}
			<div className={styles.actions}>
				<Button hierarchy="tertiary" disabled={action.pending} onClick={() => decide(false)}>
					{t("reject")}
				</Button>
				<Button
					hierarchy="secondary"
					semantic={remove ? "negative" : "neutral"}
					disabled={action.pending || Boolean(remove && !target)}
					onClick={() => decide(true)}
				>
					{remove ? t("remove") : t("add", items.length)}
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}
function Preview({ item }: { item: Draft }) {
	const { t } = useMessages(accessMessages);
	const fields = [
		["note", item.description],
		["context", item.context],
		["excerpt", item.excerpt],
		["links", item.links?.join("\n")],
	] as const;
	return (
		<div className={styles.preview}>
			<bdi>{item.title}</bdi>
			{fields.some(([, value]) => value) ? (
				<details>
					<summary>{t("details")}</summary>
					{fields.map(([key, value]) =>
						value ? (
							<div key={key}>
								<strong>{t(key)}</strong>
								<div dir="auto">{value}</div>
							</div>
						) : null,
					)}
				</details>
			) : null}
		</div>
	);
}
