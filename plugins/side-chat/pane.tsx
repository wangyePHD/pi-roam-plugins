import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, CopyButton, Dropdown, IconButton, TextArea } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	ForumIcon,
	type Held,
	plugin,
	RefreshIcon,
	ReplyIcon,
	StopCircleIcon,
	slotOf,
	useAction,
	useHeld,
	useHost,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	type SessionPartProps,
	useOpenConversation,
	useSessionSide,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useImeGuard } from "./ime.ts";
import { messages } from "./messages.ts";
import styles from "./pane.module.css";
import { Side, type Turn } from "./plugin.ts";
import { useLimits } from "./settings.tsx";

const web = plugin("tswy.side-chat");
// Drafts follow a conversation. One-shot exchanges are also scoped to this exact frame. Page memory only.
const drafts = web.pageSlot<{
	text: string;
	provider: string;
	pending?: string;
	custom?: { provider: string; choice: string };
}>("drafts", {
	initial: { text: "", provider: "" },
});
const opening = web.pageSlot<{ text: string; plain?: boolean } | null>("opening", { initial: null });
const quotation = web.pageSlot<{ text: string; expires: number } | null>("quotation", { initial: null });
function usePart(session: SessionId, conversation: ConversationKey) {
	const side = useSessionSide();
	return JSON.stringify([side?.area, session, conversation]);
}
function asQuote(text: string) {
	return `${text
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n")}\n\n`;
}
// Launch observes access even with the pane closed. A late RPC failure must not restore a revoked draft.
export function useDiscardOnRevocation(session: SessionId, conversation: ConversationKey, revoked: boolean) {
	const host = useHost();
	const part = usePart(session, conversation);
	useLayoutEffect(() => {
		if (!revoked) return;
		slotOf(host, opening, part).remove();
		slotOf(host, quotation, part).remove();
		slotOf(host, drafts, JSON.stringify([session, conversation])).remove();
	}, [host, session, conversation, part, revoked]);
}
export function usePrefill(session: SessionId, conversation: ConversationKey) {
	const slot = slotOf(useHost(), opening, usePart(session, conversation));
	return useCallback(
		(text: string, plain = false) => {
			slot.set({ text, plain });
		},
		[slot],
	);
}
export function MainInsert({ where, insert, focus }: ComposerButtonProps) {
	const side = useSessionSide();
	return side && where.session && where.conversation !== undefined ? (
		<Receiver session={where.session} conversation={where.conversation} insert={insert} focus={focus} />
	) : null;
}
function Receiver({
	session,
	conversation,
	insert,
	focus,
}: SessionPartProps & Pick<ComposerButtonProps, "insert" | "focus">) {
	const main = useMainConversation(session);
	const part = usePart(session, conversation);
	const [pending] = usePageSlot(quotation, part);
	const slot = slotOf(useHost(), quotation, part);
	useLayoutEffect(() => {
		if (!pending || main.kind !== "ready" || main.main !== conversation || slot.read() !== pending) return;
		// Consume before inserting, including on a StrictMode replay and after switching back from the phone tab.
		slot.remove();
		if (Date.now() < pending.expires) {
			insert(pending.text);
			focus();
		}
	}, [pending, main, conversation, slot, insert, focus]);
	return null;
}

export function Pane({ session, conversation }: SessionPartProps) {
	const part = usePart(session, conversation);
	return <Thread key={part} part={part} session={session} conversation={conversation} />;
}
const READ = ["thread"] as const;
type ThreadHold = Held<typeof Side, typeof READ>;
type Writer = NonNullable<ThreadHold["can"]["send"]>;
function Thread({ session, conversation, part }: SessionPartProps & { part: string }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Side, { session, conversation }, READ);
	const choice = useHeld(ConversationChoice, { session, conversation }, ["model"]);
	const current = choice.kind === "ready" ? choice.held.data.model : undefined;
	const draftKey = JSON.stringify([session, conversation]);
	useDiscardOnRevocation(
		session,
		conversation,
		hold.kind === "unavailable" || choice.kind === "unavailable" || (hold.kind === "ready" && !hold.held.can.send),
	);
	if (hold.kind === "loading") return <div className={styles.empty}>{t("load")}</div>;
	if (hold.kind !== "ready")
		return (
			<div className={styles.empty}>
				<ErrorLine text={hold.kind === "failed" ? hold.error : t("unavailable")} />
			</div>
		);
	const { held } = hold;
	const thread = held.data.thread;
	if (choice.kind === "failed")
		return (
			<div className={styles.empty}>
				<ErrorLine text={choice.error} />
			</div>
		);
	if (!held.can.send || choice.kind === "unavailable") return <div className={styles.empty}>{t("unavailable")}</div>;
	return (
		<Chat
			session={session}
			part={part}
			conversation={conversation}
			held={held}
			send={held.can.send}
			current={current}
			draftKey={draftKey}
			thread={thread}
		/>
	);
}

type Models = { provider: string; current: string; models: readonly string[] };
// A catalog is usable only for the model selection it was requested for. Ignore late completions.
function useModels(send: Writer, current: ModelChoice | null | undefined) {
	const { overlap } = useAction(send);
	const modelKey = current ? JSON.stringify([current.provider, current.model, current.thinking]) : undefined;
	const [revision, reload] = useState(0);
	const [result, setResult] = useState<{ modelKey: string; revision: number; models?: Models; error?: string }>();
	useEffect(() => {
		if (modelKey === undefined) return;
		let active = true;
		void overlap((ctx) => send.models({}, ctx)).then((response) => {
			if (active)
				setResult({
					modelKey,
					revision,
					...(response.kind === "done" ? { models: response.value } : { error: response.error }),
				});
		});
		return () => {
			active = false;
		};
	}, [send, overlap, modelKey, revision]);
	const loaded = result && result.modelKey === modelKey && result.revision === revision ? result : undefined;
	return {
		options:
			current && loaded?.models?.provider === current.provider && loaded.models.current === current.model
				? loaded.models
				: undefined,
		error: loaded?.error,
		loading: current === undefined || (modelKey !== undefined && !loaded),
		retry: () => reload((n) => n + 1),
	};
}

const activityFields = ["conversations", "subagents"] as const;
function MainActivity({ session, conversation }: { session: SessionId; conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const agent = useSessionAgent(session, activityFields);
	if (agent.kind !== "ready") return null;
	const data = agent.held.data;
	const run = data.conversations.rows.find((c) => c.conversation === conversation)?.run;
	if (!run) return null;
	const count = data.subagents.rows.filter((c) => c.conversation !== conversation && c.run.kind === "busy").length;
	const step = run.kind === "busy" ? run.work?.step : undefined;
	const status =
		run.kind === "idle"
			? t("mainIdle")
			: run.kind === "failed"
				? t("mainFailed")
				: run.kind === "stopped"
					? t("mainStopped")
					: step?.kind === "compacting"
						? t("mainCompact")
						: step?.kind === "thinking"
							? t("mainWriting")
							: step?.kind === "tools" && step.names.length
								? t("mainTools", [...new Set(step.names)].slice(0, 3).join(" · "))
								: t("mainBusy");
	const caption = count ? `${status} · ${t("agents", count)}` : status;
	return (
		<span className={styles.activity} data-side-main={run.kind} title={caption}>
			{caption}
		</span>
	);
}

function Chat({
	session,
	part,
	conversation,
	held,
	thread,
	send,
	current,
	draftKey,
}: {
	session: SessionId;
	part: string;
	conversation: ConversationKey;
	held: ThreadHold;
	thread: ThreadHold["data"]["thread"];
	send: Writer;
	current: ModelChoice | null | undefined;
	draftKey: string;
}) {
	const { t } = useMessages(messages);
	const limits = useLimits();
	const ime = useImeGuard();
	const narrow = useNarrowViewport();
	const shown = usePaneShown();
	const host = useHost();
	const openMain = useOpenConversation();
	const [request] = usePageSlot(opening, part);
	const openingSlot = slotOf(host, opening, part);
	const input = useRef<HTMLTextAreaElement>(null);
	const [saved, setSaved] = usePageSlot(drafts, draftKey);
	const draft = saved.text;
	function setDraft(text: string) {
		setSaved((old) => ({ ...old, text, provider: text ? old.provider || current?.provider || "" : "" }));
	}
	const [notice, setNotice] = useState<"inserted" | "noComposer">();
	const [quote] = usePageSlot(quotation, part);
	const quoteSlot = slotOf(host, quotation, part);
	const custom = saved.custom;
	const [clearing, setClearing] = useState(false);
	const { options, error, loading, retry } = useModels(send, current);
	const ask = useAction(send);
	const refresh = useAction(send);
	const stop = held.can.stop;
	const cancel = useAction(stop);
	const running = thread.turns.find((turn) => turn.status === "running");
	const busy = !!running || !!saved.pending || ask.pending || refresh.pending || clearing;
	const provider = options?.provider;
	const changed =
		!!current &&
		((!!thread.provider && current.provider !== thread.provider) ||
			(!!saved.provider && saved.provider !== current.provider));
	const selected = custom?.provider === provider ? custom?.choice : thread.provider === provider ? thread.choice : "";
	const choice = selected ?? "";
	const invalid = !!options && !!choice && !options.models.includes(choice);
	const unavailable = !options || !provider || !options.current;
	const tooLong = draft.length > 24000;
	const enabled = !busy && !changed && !unavailable && !invalid && !tooLong && draft.trim() !== "";
	const list = useRef<HTMLDivElement>(null);
	const [atEnd, setAtEnd] = useState(true);
	const last = thread.turns.at(-1);
	useLayoutEffect(() => {
		if (!shown || !request || openingSlot.read() !== request) return;
		openingSlot.remove();
		if (request.text)
			setSaved((before) => ({
				...before,
				text: `${before.text ? `${before.text}\n\n` : ""}${request.plain ? request.text : asQuote(request.text)}`,
				provider: before.provider || current?.provider || "",
			}));
		if (!narrow) input.current?.focus();
	}, [request, openingSlot, shown, narrow, setSaved, current]);
	const end = useCallback(() => {
		const el = list.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, []);
	useLayoutEffect(() => {
		if (!shown || !atEnd) return;
		end();
		const content = list.current?.firstElementChild;
		if (!content) return;
		const observer = new ResizeObserver(end);
		observer.observe(content);
		return () => observer.disconnect();
	}, [shown, atEnd, end]);
	const insert = useCallback(
		(text: string) => {
			if (!openMain) return;
			setNotice(undefined);
			quoteSlot.set({ text: `\n\n${asQuote(text)}`, expires: Date.now() + 2500 });
			openMain(conversation);
		},
		[quoteSlot, conversation, openMain],
	);
	const prior = useRef(false);
	useEffect(() => {
		if (!quote) {
			if (prior.current) setNotice("inserted");
			prior.current = false;
			return;
		}
		prior.current = true;
		const timer = setTimeout(
			() => {
				if (quoteSlot.read() === quote) {
					prior.current = false;
					quoteSlot.remove();
					setNotice("noComposer");
				}
			},
			Math.max(0, quote.expires - Date.now()),
		);
		return () => clearTimeout(timer);
	}, [quote, quoteSlot]);
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(undefined), 3200);
		return () => clearTimeout(timer);
	}, [notice]);
	const submit = async () => {
		if (!enabled || !provider) return;
		const question = draft.trim();
		const id = uuidv7();
		setSaved({ ...saved, text: "", provider: "", pending: id });
		setAtEnd(true);
		end();
		const result = await ask.run((ctx) => send.ask({ question, id, choice, provider, limits }, ctx));
		// A revoked grant clears the request marker too; a late refusal must not revive the draft.
		setSaved((before) =>
			before.pending !== id
				? before
				: result.kind === "failed"
					? { ...before, pending: undefined, text: before.text ? `${draft}\n\n${before.text}` : draft, provider }
					: { ...before, pending: undefined },
		);
		if (result.kind === "failed") retry();
	};
	const snapshot = thread.snapshot
		? t(
				"snapshot",
				new Date(thread.snapshot).toLocaleString(undefined, {
					month: "short",
					day: "numeric",
					hour: "2-digit",
					minute: "2-digit",
					second: "2-digit",
				}),
				thread.count,
			)
		: t("fresh");
	return (
		<section className={styles.root} aria-label={t("title")} data-main-foot="">
			<header className={styles.bar}>
				<div className={styles.line}>
					{options && !unavailable ? (
						<Dropdown.Root<string>
							disabled={busy || changed}
							value={choice}
							onValueChange={(value) => {
								if (value !== null)
									setSaved((before) => ({ ...before, custom: { provider: options.provider, choice: value } }));
							}}
						>
							<Dropdown.Trigger
								className={styles.picker}
								density="compact"
								variant="ghost"
								aria-label={t("model")}
								title={choice || options.current}
							>
								<span className={styles.model}>{choice || t("follow", options.current)}</span>
								<Dropdown.Icon />
							</Dropdown.Trigger>
							<Dropdown.Portal>
								<Dropdown.Positioner>
									<Dropdown.Popup>
										<Dropdown.ScrollUpArrow />
										<Dropdown.List>
											{["", ...options.models].map((model) => (
												<Dropdown.Item value={model} key={model}>
													<Dropdown.ItemText>{model || t("follow", options.current)}</Dropdown.ItemText>
													<Dropdown.ItemIndicator />
												</Dropdown.Item>
											))}
										</Dropdown.List>
										<Dropdown.ScrollDownArrow />
									</Dropdown.Popup>
								</Dropdown.Positioner>
							</Dropdown.Portal>
						</Dropdown.Root>
					) : (
						<span>{loading ? t("load") : ""}</span>
					)}

					<div className={styles.tools}>
						<IconButton
							aria-label={t("refresh")}
							title={t("refresh")}
							disabled={busy || changed || unavailable}
							onClick={() => {
								void refresh.run((ctx) => send.refresh({ limits }, ctx)).then(retry);
							}}
						>
							<RefreshIcon />
						</IconButton>
						<ConfirmPopover
							title={t("clearTitle")}
							text={t("clearText")}
							act={t("confirm")}
							trigger={
								<IconButton
									aria-label={t("clear")}
									title={t("clear")}
									disabled={busy || (!last && !thread.snapshot && !thread.provider && !draft && !custom)}
								>
									<DeleteIcon />
								</IconButton>
							}
							onConfirm={async (ctx) => {
								setClearing(true);
								try {
									await send.clear({}, ctx);

									setSaved({ text: "", provider: "" });
									setNotice(undefined);
									retry();
								} finally {
									setClearing(false);
								}
							}}
						/>
					</div>
				</div>
				<MainActivity session={session} conversation={conversation} />
				<span className={styles.snapshot} title={snapshot}>
					{snapshot}
				</span>
			</header>
			<div
				className={styles.history}
				ref={list}
				onScroll={(event) => {
					const el = event.currentTarget;
					setAtEnd(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
				}}
			>
				<div className={styles.stack} data-selectable="">
					{thread.turns.length === 0 ? (
						<div className={styles.empty}>
							<ForumIcon />
							<strong>{t("welcome")}</strong>
							<span>{t("intro")}</span>
						</div>
					) : (
						thread.turns.map((turn) => (
							<Exchange key={turn.id} turn={turn} insert={openMain ? insert : undefined} />
						))
					)}
				</div>
			</div>
			<footer className={styles.foot}>
				{!atEnd ? (
					<div className={styles.jump}>
						<IconButton
							hierarchy="secondary"
							aria-label={t("goEnd")}
							onClick={() => {
								setAtEnd(true);
								end();
							}}
						>
							<ArrowDownwardIcon />
						</IconButton>
					</div>
				) : null}
				{notice ? <output>{t(notice)}</output> : null}
				{invalid ? (
					<div role="alert" className={styles.problem}>
						{t("reselect")}
					</div>
				) : null}
				{changed ? (
					<div role="alert" className={styles.problem}>
						{t("changed")}
					</div>
				) : null}
				{unavailable && !loading ? (
					<div className={styles.line}>
						<span className={styles.problem}>{error || t("unavailable")}</span>
						<Button density="compact" hierarchy="tertiary" onClick={retry}>
							{t("retry")}
						</Button>
					</div>
				) : null}
				<ErrorLine text={ask.error ?? refresh.error ?? cancel.error ?? (tooLong ? t("long") : undefined)} />
				<TextArea
					ref={input}
					className={styles.field}
					aria-label={t("ask")}
					placeholder={t("ask")}
					value={draft}
					rows={3}
					disabled={clearing}
					onChange={(e) => setDraft(e.target.value)}
					{...ime.handlers}
					onKeyDown={(event) => {
						if (
							event.key !== "Enter" ||
							ime.composing(event) ||
							event.shiftKey ||
							event.altKey ||
							(narrow && !event.ctrlKey && !event.metaKey)
						)
							return;
						event.preventDefault();
						void submit();
					}}
				/>
				<div className={styles.line}>
					<span>{draft.length > 20000 ? `${draft.length} / 24,000` : ""}</span>
					{running && stop ? (
						<IconButton
							density="default"
							hierarchy="secondary"
							semantic="negative"
							aria-label={cancel.pending ? t("stopping") : t("stop")}
							title={t("stop")}
							disabled={cancel.pending}
							onClick={() => void cancel.run((ctx) => stop.cancel({ id: running.id }, ctx))}
						>
							<StopCircleIcon />
						</IconButton>
					) : (
						<IconButton
							density="default"
							hierarchy="primary"
							disabled={!enabled}
							title={t("send")}
							aria-label={t("send")}
							onClick={() => void submit()}
						>
							<ArrowUpwardIcon />
						</IconButton>
					)}
				</div>
			</footer>
		</section>
	);
}

const Exchange = memo(function Exchange({ turn, insert }: { turn: Turn; insert?: (text: string) => void }) {
	const { t } = useMessages(messages);
	const active = turn.status === "running";
	return (
		<article className={styles.exchange}>
			<div className={styles.question}>{turn.question}</div>
			{turn.answer ? (
				<div className={styles.answer}>
					<Markdown text={turn.answer} writing={active} breaks components={imageLinks} />
				</div>
			) : null}
			{turn.status !== "done" ? (
				<output className={active || turn.status === "stopped" ? styles.info : styles.problem}>
					{active ? <WorkingMark working /> : null}
					{t(turn.status)}
				</output>
			) : null}
			<div className={styles.info}>
				<span className={styles.model} title={turn.model}>
					{turn.model}
				</span>
				{turn.tokens > 0 ? <span>{t("tokens", turn.tokens)}</span> : null}
				{turn.answer ? (
					<>
						<CopyButton
							value={turn.answer}
							aria-label={t("copy")}
							title={t("copy")}
							copiedLabel={t("copied")}
							errorLabel={t("copyError")}
						/>
						{insert && !active ? (
							<IconButton aria-label={t("quote")} title={t("quote")} onClick={() => insert(turn.answer)}>
								<ReplyIcon />
							</IconButton>
						) : null}
					</>
				) : null}
			</div>
		</article>
	);
});
