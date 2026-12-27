import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useWatch } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { Job, Result, Target } from "./contract.ts";
import s from "./hub.module.css";
import { latest, observe, snapshot, tail } from "./reply.ts";
import { partsFor, sentText } from "./roster.ts";

function useFeed(id: Target["id"], main: Target["main"], enabled = true) {
	const h = useHeld(AgentConversation, enabled ? { session: id, conversation: main } : undefined, []);
	const held = h.kind === "ready" ? h.held : undefined;
	const raw = useWatch(held?.can.read?.view);
	const view = snapshot(raw);
	const action = useAction(held);
	return { h, held, action, raw, view };
}

export type { Result } from "./contract.ts";
export function Dispatch({
	job,
	allowed,
	offline,
	started,
	done,
}: {
	job: Job;
	allowed: boolean;
	offline: boolean;
	started: (job: Job, baseline: number) => void;
	done: (result: Result) => void;
}) {
	const { h, held, action, view, raw } = useFeed(job.id, job.main, allowed && !offline);
	const sent = useRef(false);
	const checkpoint = useRef(job.baseline);
	const send = held?.can.send;
	const { run } = action;
	useEffect(() => {
		if (sent.current) return;
		const reject = (error: string) => {
			sent.current = true;
			done({ key: job.key, attempt: job.attempt, error, baseline: job.baseline });
		};
		if (offline) return reject("主机离线，未提交。");
		if (!allowed) return reject("项目成员或主对话已变更，未派发。");
		if (h.kind === "loading") return;
		if (h.kind === "failed") return reject(h.error);
		if (h.kind !== "ready" || !send || !held?.can.read) return reject("无权向此会话发送。");
		if (raw === undefined) return;
		if (!view) return reject("主对话不可用。");
		sent.current = true;
		const baseline = job.baseline ?? tail(view);
		checkpoint.current = baseline;
		started(job, baseline);
		void run((ctx) => send.submit({ parts: partsFor(job), whenBusy: job.when, requestId: job.key }, ctx)).then((r) =>
			done({
				key: job.key,
				attempt: job.attempt,
				baseline,
				error: r.kind === "done" ? undefined : r.kind === "failed" ? r.error : "未提交，请重试。",
			}),
		);
	}, [started, offline, allowed, done, send, held, h, raw, view, run, job]);
	useEffect(() => {
		const timeout = setTimeout(() => {
			const submitted = sent.current;
			sent.current = true;
			done({
				key: job.key,
				attempt: job.attempt,
				baseline: checkpoint.current,
				timeout: submitted,
				error: submitted ? "提交超时，结果未确认。请先检查会话动态。" : "连接超时，尚未提交。",
			});
		}, 20000);
		return () => clearTimeout(timeout);
	}, [done, job]);
	return null;
}
export function Live({
	target,
	person,
	job,
	quote,
}: {
	target: Target;
	person: string;
	job?: Job;
	quote: (text: string) => void;
}) {
	const { h, held, action, view } = useFeed(target.id, target.main);
	const [confirm, setConfirm] = useState(false);

	const [recent, setRecent] = useState(false);
	const stop = held?.can.stop;
	const busy = target.status === "busy" || target.status === "waiting";
	useEffect(() => {
		if (!busy) setConfirm(false);
	}, [busy]);
	if (h.kind === "loading") return <span>连接中…</span>;
	if (!held?.can.read || !view) return <span>{h.kind === "failed" ? h.error : "对话暂不可读"}</span>;
	const reply =
		job && job.baseline !== undefined
			? observe(view, job.baseline, person, sentText(job), job.directory?.ticket)
			: undefined;
	const output = recent || !reply ? latest(view) : reply.text;
	const failure =
		reply && !reply.text && target.status === "failed"
			? `运行失败：${target.reason || "请查看原对话的错误详情。"}`
			: undefined;
	return (
		<div className={s.response}>
			{failure && (
				<div role="alert" className={s.error}>
					{failure}
				</div>
			)}
			<div className={s.line}>
				<span className={s.small}>{recent || !reply ? "会话最新回复（不限定任务）" : reply.label}</span>
				{reply && (
					<button type="button" className={s.link} onClick={() => setRecent(!recent)}>
						{recent ? "返回任务" : job?.mode === "smart" ? "最新汇总 / 会话动态" : "会话动态"}
					</button>
				)}
				{busy && stop && (
					<button type="button" className={s.danger} onClick={() => setConfirm(!confirm)}>
						{confirm ? "取消" : "停止…"}
					</button>
				)}
			</div>
			{confirm && busy && stop && (
				<div className={s.line}>
					停止该主对话当前运行，可能影响其他任务。
					<button
						type="button"
						className={s.danger}
						disabled={action.pending}
						onClick={() => {
							void action.run((ctx) => stop.abort(ctx));
							setConfirm(false);
						}}
					>
						确认停止
					</button>
				</div>
			)}
			{action.error && <p className={s.error}>{action.error}</p>}
			{output ? (
				<>
					<div data-hub-answer="" className={s.answer}>
						{/^\*\*[a-zA-Z0-9_-]+\*\*$/.test(output) ? (
							<strong>{output.slice(2, -2)}</strong>
						) : (
							<Markdown text={output} writing={false} components={imageLinks} breaks />
						)}
					</div>
					<div className={s.line}>
						<button className={s.link} type="button" onClick={() => quote(output)}>
							引用到草稿
						</button>
					</div>
				</>
			) : !reply || recent ? (
				<p className={s.small}>最近窗口没有最终回复。</p>
			) : null}
		</div>
	);
}
