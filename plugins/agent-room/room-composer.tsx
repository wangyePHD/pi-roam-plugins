import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import styles from "./composer.module.css";
import type { RoomMember } from "./contract.ts";
import { HARNESS_INFO } from "./models.ts";
import { teamLead } from "./room-feed.tsx";
import { Avatar, memberLabel } from "./room-shared.tsx";

type Picker = { index: number; mention?: { start: number; end: number; query: string } };
const help = "默认交给编排者按需分派；也可以单独跟某位成员说。";
const automatic = "编排者统一处理（按需分派）";
const publicHint = "发给编排者的消息会公开到主会话，编排者可向其他成员派工。";

function harnessTitle(member: RoomMember) {
	return HARNESS_INFO.find((h) => h.id === member.harness)?.title ?? member.harness;
}

function AtSign() {
	return (
		<svg
			aria-hidden="true"
			width="17"
			height="17"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
		>
			<circle cx="12" cy="12" r="4" />
			<path d="M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4 7.48" />
		</svg>
	);
}

export function RoomComposer({
	members,
	running,
	send,
	selected,
	onSelect,
}: {
	members: readonly RoomMember[];
	running: boolean;
	send: (message: string, memberId: string) => Promise<boolean>;
	selected: string;
	onSelect: (id: string) => void;
}) {
	const input = useRef<HTMLTextAreaElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const composing = useRef(false);
	const id = useId();
	// Key drafts by the actual audience, not a roster index or the current view.
	// The lead and main thread are both public. Promotion must never publish an old DM.
	const [drafts, setDrafts] = useState(() => new Map<string, string>());
	const [sending, setSending] = useState(false);
	const [picker, setPicker] = useState<Picker | null>(null);
	const disabled = running || sending || !members.length;
	const current = members.findIndex((m) => m.id === selected) + 1;
	const target = members[current - 1];
	const lead = teamLead(members);
	const toLead = !!target && target === lead;
	const recipient = toLead ? "" : (target?.id ?? "");
	const message = drafts.get(recipient) ?? "";
	const roster = JSON.stringify([lead?.id, ...members.map((m) => m.id)]);
	const hint = toLead ? publicHint : target ? `私聊 · 只发给 ${memberLabel(target, current)}` : help;
	const mention = picker?.mention;
	// 0 为自动编排；匹配后仍用会话中的原编号，避免重名成员混淆。
	const choices = members.map((_, i) => i + 1);
	const options = mention
		? choices.filter((n) => {
				const m = members[n - 1];
				if (/^\d+$/.test(mention.query)) return String(n).startsWith(mention.query);
				return [memberLabel(m, n), m === lead ? "编排者" : "", m.harness, harnessTitle(m), m.model].some((text) =>
					text.toLowerCase().includes(mention.query),
				);
			})
		: [0, ...choices];
	const open = !!picker && !disabled && options.length > 0;
	const index = Math.min(picker?.index ?? 0, options.length - 1);
	const activeId = open ? `${id}-${options[index]}` : undefined;

	// A roster change invalidates an in-progress IME edit and numbered menu choices.
	const previousRoster = useRef(roster);
	useLayoutEffect(() => {
		if (disabled || previousRoster.current !== roster) {
			composing.current = false;
			setPicker(null);
		}
		previousRoster.current = roster;
	}, [disabled, roster]);
	useLayoutEffect(() => {
		const menu = list.current;
		const row = menu?.children[index];
		if (!open || !menu || !(row instanceof HTMLElement)) return;
		// 只滚动候选列表，不移动外面的会话。
		const bottom = row.offsetTop + row.offsetHeight;
		if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
		else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
	}, [open, index]);

	function setMessage(text: string, moveTo?: string) {
		setDrafts((before) => {
			const next = new Map(before);
			next.delete(recipient);
			// An inline @ can address the preceding public text to a worker. Never
			// forward a DM or overwrite a different conversation's existing draft.
			const key = !recipient && moveTo && !before.has(moveTo) ? moveTo : recipient;
			if (text) next.set(key, text);
			return next;
		});
	}

	function suggest(box: HTMLTextAreaElement) {
		const end = box.selectionStart;
		// 中文可直接接 @，忽略邮箱地址中的 @。
		const match = /(?:^|[^\w.%+-])[@＠]([^\s@＠]*)$/u.exec(box.value.slice(0, end));
		if (!match || composing.current || end !== box.selectionEnd) {
			setPicker(null);
			return;
		}
		setPicker({ index: 0, mention: { start: end - match[1].length - 1, end, query: match[1].toLowerCase() } });
	}

	function choose(n: number) {
		if (disabled) return;
		const box = input.current;
		const member = members[n - 1];
		if (box && mention) {
			// @ 是收件人选择器，不把检索词发送给成员。
			box.setRangeText("", mention.start, mention.end, "start");
			setMessage(box.value, member === lead ? undefined : member?.id);
		}
		setPicker(null);
		onSelect(member?.id ?? "");
		box?.focus({ preventScroll: true });
	}

	async function submit() {
		const text = message.trim();
		if (!text || disabled || composing.current || mention) return;
		setPicker(null);
		setSending(true);
		try {
			if (await send(text, recipient)) {
				setDrafts((before) => {
					// A final input event may have arrived before the disabled state committed.
					if (before.get(recipient) !== message) return before;
					const next = new Map(before);
					next.delete(recipient);
					return next;
				});
			}
		} finally {
			setSending(false);
		}
	}

	function keyDown(e: KeyboardEvent<HTMLButtonElement | HTMLTextAreaElement>) {
		if (disabled) return;
		if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) {
			// 输入法取消候选时，不触发上一层的「返回主会话」。
			e.stopPropagation();
			return;
		}
		const typing = e.currentTarget === input.current;
		if (e.key === "Enter" && !e.shiftKey && (e.repeat || (mention && !open))) {
			e.preventDefault();
		} else if (picker && e.key === "Escape") {
			e.preventDefault();
			setPicker(null);
		} else if ((open || !typing) && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
			e.preventDefault();
			const step = e.key === "ArrowDown" ? 1 : -1;
			setPicker({ mention, index: open ? (index + step + options.length) % options.length : current });
		} else if (open && !e.shiftKey && (e.key === "Enter" || (typing ? e.key === "Tab" : e.key === " "))) {
			e.preventDefault();
			choose(options[index]);
		} else if (typing && e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			void submit();
		}
	}

	if (!members.length) return null;
	return (
		<div className={styles.dock}>
			<div id={`${id}-hint`} className={styles.hint} data-public={toLead} aria-live="polite" hidden={!target}>
				{hint}
			</div>
			<div className={styles.composer}>
				<textarea
					key={roster}
					ref={input}
					className={styles.input}
					aria-label="对成员说"
					aria-describedby={`${id}-hint`}
					aria-autocomplete="list"
					aria-controls={open && mention ? id : undefined}
					aria-activedescendant={mention && activeId}
					rows={2}
					placeholder={running ? "成员正在工作，结束后可继续对话…" : "说点什么，输入 @ 指定成员…"}
					disabled={disabled}
					value={message}
					onChange={(e) => {
						setMessage(e.currentTarget.value);
						suggest(e.currentTarget);
					}}
					onCompositionStart={() => {
						composing.current = true;
						setPicker(null);
					}}
					onCompositionEnd={(e) => {
						composing.current = false;
						suggest(e.currentTarget);
					}}
					onSelect={(e) => {
						if (
							mention &&
							(e.currentTarget.selectionStart !== mention.end || e.currentTarget.selectionEnd !== mention.end)
						)
							setPicker(null);
					}}
					onBlur={() => {
						composing.current = false;
						setPicker(null);
					}}
					onKeyDown={keyDown}
				/>
				<div className={styles.tools}>
					<button
						type="button"
						role="combobox"
						className={styles.target}
						aria-label="发给"
						aria-describedby={`${id}-target ${id}-hint`}
						aria-expanded={open && !mention}
						aria-controls={open && !mention ? id : undefined}
						aria-activedescendant={mention ? undefined : activeId}
						title={hint}
						disabled={disabled}
						onBlur={() => setPicker(null)}
						onKeyDown={keyDown}
						onClick={(e) => {
							e.currentTarget.focus({ preventScroll: true });
							setPicker(open && !mention ? null : { index: current });
						}}
					>
						{target ? <Avatar member={target} number={current} size={19} /> : <AtSign />}
						<span id={`${id}-target`} className={styles.name}>
							{target ? memberLabel(target, current) : "自动编排"}
						</span>
						<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none">
							<path
								d="m3 4.5 3 3 3-3"
								stroke="currentColor"
								strokeWidth="1.4"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</button>
					<button
						type="button"
						className={styles.send}
						aria-label="发送"
						title="Enter 发送，Shift + Enter 换行"
						disabled={disabled || !!mention || !message.trim()}
						onPointerDown={(e) => {
							// Blur must not dismiss a picker/IME and re-enable this same click.
							if (mention || composing.current) e.preventDefault();
						}}
						onClick={() => void submit()}
					>
						<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none">
							<path
								d="M12 20V4m-7 7 7-7 7 7"
								stroke="currentColor"
								strokeWidth="2"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</button>
				</div>
				{mention && !open && !disabled && <output className={styles.list}>未找到成员，按 Esc 取消选择</output>}
				{open && (
					<div ref={list} className={styles.list} id={id} role="listbox" aria-label="选择接收成员">
						{options.map((n, i) => {
							const member = members[n - 1];
							const label = member
								? `${n} · ${memberLabel(member, n)}${member === lead ? "（编排者）" : ""}`
								: automatic;
							return (
								<button
									key={member?.id ?? ""}
									id={`${id}-${n}`}
									type="button"
									role="option"
									aria-selected={current === n}
									aria-label={label}
									aria-description={member && member === lead ? publicHint : undefined}
									title={member && member === lead ? publicHint : label}
									tabIndex={-1}
									className={styles.option}
									data-active={index === i}
									onMouseMove={() => {
										if (index !== i) setPicker({ index: i, mention });
									}}
									onMouseDown={(e) => e.preventDefault()}
									onClick={() => choose(n)}
								>
									{member ? <Avatar member={member} number={n} size={21} /> : <AtSign />}
									<span className={styles.name}>{label}</span>
									{member && <small>{member === lead ? "公开 · 可派工" : harnessTitle(member)}</small>}
								</button>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
}
