import { idOf, lastName, parentPath, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { FolderIcon, messageOf, OpenInNewIcon, useAction, useHeld, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { FileLinks, FilePane, FilesPane, useFileLink } from "@earendil-works/pi-roam/v1/web/files";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./file-actions.module.css";
import { fileTarget, pathLabel } from "./file-target.ts";
import { fileScope } from "./inline-files.tsx";
import { writeClipboard } from "./user-copy.tsx";

type At = { session: SessionId; conversation: ConversationKey };
type Pick = { button: HTMLElement; raw: string; id: number; keyboard: boolean };
const buttonSelector =
	'[data-transcript-markdown] button[data-mention-open="pi.files.file"],code[data-tswy-inline-path]';
const passing = new WeakSet<HTMLElement>();
const readPath = (b: Element) =>
	b.matches("code[data-tswy-inline-path]")
		? (b.textContent ?? "")
		: (b.querySelector('[data-file-chip="name"]')?.textContent ?? "");

export function FileActions(at: At) {
	const marker = useRef<HTMLSpanElement>(null);
	const [pick, set] = useState<Pick>();
	const close = useCallback(() => set(undefined), []);
	useLayoutEffect(() => {
		const doc = marker.current?.ownerDocument;
		if (!doc) return;
		let id = 0;
		function choose(e: MouseEvent) {
			if (
				e.defaultPrevented ||
				e.metaKey ||
				e.ctrlKey ||
				e.altKey ||
				e.shiftKey ||
				e.button !== 0 ||
				!(e.target instanceof Element)
			)
				return;
			// Splitting the area reparents the transcript. Resolve its live pane on every click.
			const pane = marker.current?.closest<HTMLElement>(fileScope);
			if (!pane) return;
			const button = e.target.closest<HTMLElement>(buttonSelector);
			if (
				!button ||
				button.closest(fileScope) !== pane ||
				passing.has(button) ||
				button.querySelector('[data-file-chip="place"],[data-mention-unavailable]')
			)
				return;
			const raw = readPath(button);
			if (!raw) return;
			e.preventDefault();
			e.stopPropagation();
			const next = { button, raw, id: ++id, keyboard: e.detail === 0 };
			set((old) => (old?.button === button ? undefined : next));
		}
		function activate(e: KeyboardEvent) {
			if (
				e.repeat ||
				e.defaultPrevented ||
				!(e.target instanceof HTMLElement) ||
				!e.target.matches("code[data-tswy-inline-path]") ||
				e.target.closest(fileScope) !== marker.current?.closest(fileScope)
			)
				return;
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				e.stopPropagation();
				e.target.click();
			}
		}
		doc.addEventListener("click", choose, true);
		doc.addEventListener("keydown", activate, true);
		return () => {
			doc.removeEventListener("click", choose, true);
			doc.removeEventListener("keydown", activate, true);
		};
	}, []);
	return (
		<>
			<span ref={marker} hidden />
			{pick &&
				createPortal(<FilePopup key={pick.id} at={at} pick={pick} close={close} />, pick.button.ownerDocument.body)}
		</>
	);
}

type Popup = { at: At; pick: Pick; close: () => void };
function FilePopup({ at, pick, close }: Popup) {
	const { button, raw, keyboard } = pick;
	const root = useRef<HTMLDivElement>(null);
	const where = useConversationLocation(at.session, at.conversation);
	const list = useMachines(at.session);
	const devices = useThings(at.session, { kind: ThisDevice });
	const row = devices.kind === "ready" ? devices.rows.at(-1) : undefined;
	const local = row ? idOf(Machine, row) : undefined;
	const start = where.kind === "ready" ? where.chosen : undefined;
	const initial = start === null ? local : start?.machine;
	const [choice, choose] = useState<MachineId>();
	const machines = list.kind === "ready" ? list.rows.filter((r) => r.access !== "none") : [];
	const requested = choice ?? initial;
	const current = machines.find((m) => m.machine === requested)?.machine;
	const selected = machines.find((m) => m.machine === current);
	const machineTitle = (m: (typeof machines)[number]) => (m.machine === local ? "本机" : m.name);
	const label = selected ? machineTitle(selected) : current && current === local ? "本机" : "会话所在机器";
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const doc = button.ownerDocument;
		const win = doc.defaultView!;
		const old = button.getAttribute("aria-expanded");
		button.setAttribute("aria-expanded", "true");
		if (el.showPopover) {
			el.setAttribute("popover", "manual");
			try {
				el.showPopover();
			} catch {
				el.removeAttribute("popover");
			}
		}
		const visual = win.visualViewport;
		const place = () => {
			if (!button.isConnected || !button.getClientRects().length || readPath(button) !== raw) {
				close();
				return;
			}
			const a = button.getBoundingClientRect();
			const vx = visual?.offsetLeft ?? 0,
				vy = visual?.offsetTop ?? 0;
			const vw = visual?.width ?? doc.documentElement.clientWidth,
				vh = visual?.height ?? win.innerHeight;
			if (a.bottom <= vy || a.top >= vy + vh || a.right <= vx || a.left >= vx + vw) {
				close();
				return;
			}
			const dock = button.closest(fileScope)?.querySelector("[data-composer-field]")?.getBoundingClientRect();
			const bottom =
				dock && dock.height > 0 && dock.top > vy + 150 && dock.top >= a.bottom
					? Math.min(vy + vh, dock.top)
					: vy + vh;
			el.style.maxWidth = `${Math.max(1, vw - 16)}px`;
			const room = Math.max(a.top - vy - 16, bottom - a.bottom - 16);
			el.style.maxHeight = `${Math.max(1, Math.min(400, bottom - vy - 16, Math.max(160, room)))}px`;
			const p = el.getBoundingClientRect();
			const left = Math.min(a.left, vx + vw - p.width - 8);
			const top = a.bottom + 8 + p.height <= bottom - 8 ? a.bottom + 8 : a.top - p.height - 8;
			el.style.left = `${Math.max(vx + 8, left)}px`;
			el.style.top = `${Math.max(vy + 8, Math.min(bottom - p.height - 8, top))}px`;
		};
		place();
		if (keyboard) el.querySelector<HTMLElement>("button:not(:disabled),select")?.focus({ preventScroll: true });
		let frame = 0;
		const schedule = () => {
			if (!frame)
				frame = win.requestAnimationFrame(() => {
					frame = 0;
					place();
				});
		};
		const scroll = (event: Event) => {
			if (event.target instanceof Node && event.target.contains(button)) schedule();
		};
		const ro = new ResizeObserver(schedule);
		ro.observe(el);
		ro.observe(button);
		const outside = (e: Event) => {
			if (e.target instanceof Node && !el.contains(e.target) && !button.contains(e.target)) close();
		};
		const escapeKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				close();
				button.focus({ preventScroll: true });
			}
		};
		doc.addEventListener("pointerdown", outside, true);
		doc.addEventListener("focusin", outside, true);
		doc.addEventListener("keydown", escapeKey, true);
		doc.addEventListener("scroll", scroll, true);
		win.addEventListener("resize", schedule);
		visual?.addEventListener("resize", schedule);
		visual?.addEventListener("scroll", schedule);
		return () => {
			ro.disconnect();
			if (old === null) button.removeAttribute("aria-expanded");
			else button.setAttribute("aria-expanded", old);
			doc.removeEventListener("pointerdown", outside, true);
			doc.removeEventListener("focusin", outside, true);
			doc.removeEventListener("keydown", escapeKey, true);
			doc.removeEventListener("scroll", scroll, true);
			win.removeEventListener("resize", schedule);
			visual?.removeEventListener("resize", schedule);
			visual?.removeEventListener("scroll", schedule);
			win.cancelAnimationFrame(frame);
		};
	}, [button, raw, close, keyboard]);
	useLayoutEffect(() => {
		const el = root.current;
		if (keyboard && el && el.ownerDocument.activeElement === el.ownerDocument.body)
			el.querySelector<HTMLElement>("button:not(:disabled),select")?.focus({ preventScroll: true });
	});
	const same = current === initial;
	return (
		<div ref={root} className={s.popup} role="dialog" aria-label="文件操作" data-tswy-files="">
			<div className={s.head}>
				<strong dir="auto">{lastName(raw) || raw}</strong>
				{machines.length > 1 || (machines.length === 1 && !selected) ? (
					<select
						aria-label="文件所在机器"
						value={current ?? ""}
						onChange={(e) => choose(machines.find((m) => m.machine === e.currentTarget.value)?.machine)}
					>
						{!selected && <option value="">选择机器</option>}
						{machines.map((m) => (
							<option value={m.machine} key={m.machine}>
								{machineTitle(m)}
							</option>
						))}
					</select>
				) : (
					<span>{label}</span>
				)}
			</div>
			<Actions
				key={JSON.stringify([current, same, start?.folder])}
				at={at}
				pick={pick}
				close={close}
				machine={current}
				folder={same ? start?.folder : undefined}
				same={same}
				machineName={label}
				onlyLocal={!!current && current === local && machines.length <= 1}
				locationError={
					list.kind === "failed"
						? list.error
						: list.kind === "unavailable"
							? "无法访问机器列表。"
							: list.kind === "ready" && requested && !current
								? "这台机器已离线或当前会话没有访问权限，请切换机器。"
								: where.kind === "failed"
									? where.error
									: where.kind === "unavailable"
										? "没有权限获取会话目录。"
										: where.kind === "ready" && !current && devices.kind !== "loading"
											? "没有可用的工作机器，请检查会话设置。"
											: ""
				}
			/>
		</div>
	);
}

const homeField = ["home"] as const;
type ActionProps = Popup & {
	locationError: string;
	machine?: MachineId;
	folder?: string;
	same: boolean;
	machineName: string;
	onlyLocal: boolean;
};
function Actions(props: ActionProps) {
	if (props.same && props.machine && pathLabel(props.pick.raw).line) return <WithLine {...props} />;
	return <ActionButtons {...props} />;
}
const locationField = ["location"] as const;
function WithLine(props: ActionProps) {
	// FileLinks is scoped to the session agent. Never send another machine's path there.
	const agent = useSessionAgent(props.at.session, locationField);
	return agent.kind === "ready" && agent.held.data.location?.machine === props.machine ? (
		<FileLinks session={props.at.session}>
			<ActionButtons {...props} />
		</FileLinks>
	) : (
		<ActionButtons {...props} />
	);
}
function ActionButtons({ at, pick, close, machine, folder, same, machineName, onlyLocal, locationError }: ActionProps) {
	const side = useSessionSide();
	const hold = useHeld(Files, machine ? { workspace: at.session, machine } : undefined, homeField);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, pending } = useAction(held);
	const home = held?.data.home;
	const { name, line } = pathLabel(pick.raw);
	const literal = fileTarget(pick.raw, folder, home?.kind === "found" ? home.home : undefined);
	const path = fileTarget(name, folder, home?.kind === "found" ? home.home : undefined);
	const reveal = useFileLink(path ?? "");
	const [error, fail] = useState("");
	const [copied, mark] = useState(false);
	const live = useRef(false);
	const request = useRef<AbortController | null>(null);
	useLayoutEffect(() => {
		live.current = true;
		return () => {
			live.current = false;
			request.current?.abort();
		};
	}, []);
	const valid = () => live.current && pick.button.isConnected && readPath(pick.button) === pick.raw;
	const native = () => {
		close();
		passing.add(pick.button);
		try {
			pick.button.click();
		} finally {
			passing.delete(pick.button);
		}
	};
	const open = async (parent: boolean) => {
		if (!side || !machine || !held || !path || pending) return;
		const target = parent ? parentPath(path) : path;
		if (!target) return;
		fail("");
		request.current?.abort();
		const task = new AbortController();
		request.current = task;
		const timeout = AbortSignal.timeout(15000);
		let useLine = false;
		const answer = await overlap(async (ctx) => {
			const signal = AbortSignal.any([task.signal, timeout, ...(ctx.abortSignal ? [ctx.abortSignal] : [])]);
			const scoped = withAbortSignal(signal, ctx);
			if (line && literal && !parent && literal !== target) {
				try {
					return await held.plain.info({ path: literal }, scoped);
				} catch (e) {
					const reason = messageOf(e);
					if (signal.aborted || !reason || !["notFound", "notFolder"].includes(reason.key)) throw e;
					useLine = true;
				}
			}
			return held.plain.info({ path: target }, scoped);
		});
		if (!valid() || task.signal.aborted || request.current !== task) return;
		if (timeout.aborted) {
			fail("连接超时，请检查机器是否在线。");
			return;
		}
		if (answer.kind === "failed") {
			fail(answer.error || "没有找到此路径，请确认所在机器和访问权限。");
			return;
		}
		const entry = answer.value;
		if (entry.kind === "directory") side.open(FilesPane, { spot: { machine, path: entry.path } }, { focus: true });
		else if (entry.kind === "file" && useLine && line && reveal && same) reveal(line, pick.button);
		else if (!parent && entry.kind === "file")
			side.open(FilePane, { machine, path: entry.path }, { focus: true, pending: true });
		else {
			fail("无法预览该类型，请打开所在文件夹。");
			return;
		}
		close();
	};
	const status = !side
		? "此窗口没有文件面板。"
		: !machine
			? locationError || "正在确认会话所在机器…"
			: hold.kind === "loading"
				? "正在连接…"
				: hold.kind === "failed"
					? hold.error
					: !held
						? "没有此机器的文件访问权限。"
						: !path
							? "无法解析路径，请确认工作目录。"
							: error;
	return (
		<>
			<div className={s.path} dir="auto">
				{literal ?? path ?? pick.raw}
			</div>
			<div className={s.buttons}>
				<button
					type="button"
					data-file-action="open"
					disabled={!held || !path || !side || pending}
					onClick={() => void open(false)}
				>
					<OpenInNewIcon />
					打开
				</button>
				<button
					type="button"
					data-file-action="folder"
					disabled={!held || !path || !side || pending}
					onClick={() => void open(true)}
				>
					<FolderIcon />
					所在文件夹
				</button>
				<button
					type="button"
					data-file-action="copy"
					onClick={async (e) => {
						const ok = await writeClipboard(
							literal ?? path ?? pick.raw,
							e.currentTarget.closest<HTMLElement>("[data-tswy-files]") ?? undefined,
						);
						if (!valid()) return;
						mark(ok);
						if (!ok) fail("复制失败，请选择上方路径手动复制。");
					}}
				>
					<svg
						width="16"
						height="16"
						viewBox="0 0 16 16"
						aria-hidden="true"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.3"
					>
						<rect x="5" y="5" width="9" height="9" rx="2" />
						<path d="M10 3V2H3a1 1 0 0 0-1 1v7h1" />
					</svg>
					{copied ? "已复制" : "复制路径"}
				</button>
			</div>
			{pending ? (
				<output>正在访问 {machineName}…</output>
			) : (
				status && (
					<div className={s.error} aria-live="polite">
						{status}
						{onlyLocal && error && <div>当前仅有本机。服务器文件需在工作区「设置 → 机器」中添加 SSH 主机。</div>}
						{same && pick.button.tagName === "BUTTON" && (
							<button type="button" onClick={native}>
								用原方式打开
							</button>
						)}
					</div>
				)
			)}
		</>
	);
}
