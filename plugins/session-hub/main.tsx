import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ArrowBackIcon,
	type Command,
	useCommand,
	useLocate,
	useMe,
	usePageSlot,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { controller } from "./mark.ts";
import { Pane } from "./pane.tsx";
import { messages, p } from "./plugin.ts";
import s from "./project.module.css";

export const backCommand: Command = { id: p.id("return"), title: messages.message("back"), icon: ArrowBackIcon };
const History = p.pageSlot<boolean>("show-history", { initial: false });
function useHistory(session: SessionId) {
	const me = useMe();
	return usePageSlot(History, JSON.stringify([session, me?.kind === "person" ? me.person : ""]));
}
export function useController(session: SessionId) {
	const loc = useLocate({ kind: "workspace", workspace: session });
	const parent = loc.kind === "ready" ? loc.path.at(-2) : undefined;
	const project = parent?.kind === Project.name && parent.present ? parent.workspace : undefined;
	const h = useWorkspace(project, ["children"]);
	if (loc.kind === "loading" || (project && h.kind === "loading")) return undefined;
	const row = h.kind === "ready" ? h.held.data.children.rows.find((r) => r.workspace === session) : undefined;
	return row?.presence.kind === "present" && row.presence.marks[controller.name] === true;
}

// The '+' picker also offers the generic side entry in a dedicated controller.
// Never mount a second dispatcher for that session.
export function Side({ session }: { session: SessionId }) {
	const active = useController(session);
	const tabs = useSessionTabs();
	const [, setChat] = useHistory(session);
	if (active === undefined) return null;
	if (!active) return <Pane session={session} />;
	const transcript = tabs?.views.find((v) => v.kind === "transcript");
	return (
		<div className={s.readOnly}>
			此会话已在主区域打开总控。
			<button
				className={s.switch}
				type="button"
				onClick={() => {
					setChat(false);
					if (transcript) tabs?.show(transcript.pane);
				}}
			>
				前往总控
			</button>
		</div>
	);
}

const DESKTOP = '[data-pane-body][data-pane="transcript"]';
const PHONE = '[data-coding-strip-body="transcript"]';
// A command host lives for the session frame, not for a particular composer,
// layout, or selected tab. Move one stable portal mount with the native Chat
// panel. Never remove, reparent, or rewrite the host's own children.
function dock(frame: HTMLElement, mount: HTMLElement) {
	const observer = new MutationObserver(attach);
	function attach() {
		observer.disconnect();
		const area = frame.querySelector<HTMLElement>(":scope > [data-coding-area]");
		const body = area?.querySelector<HTMLElement>(`${PHONE},${DESKTOP}`);
		const into = body?.querySelector<HTMLElement>(":scope > [data-pane-element]:not([data-pane-kept])") ?? body;
		if (!into || into.closest("[data-coding-session]") !== frame) {
			mount.remove();
			observer.observe(frame, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ["data-pane", "data-pane-kept"],
			});
			return;
		}
		if (mount.parentElement !== into) {
			into.append(mount);
			const button = mount.querySelector<HTMLButtonElement>("[data-hub-return]");
			if (button && document.activeElement === document.body && button.getClientRects().length)
				button.focus({ preventScroll: true });
		}
		// Observe only the path to the pane. Transcript streaming and typing don't
		// cause frame-wide searches. A replaced layout/tab rebinds before paint.
		for (let node: HTMLElement | null = into; node; node = node.parentElement) {
			observer.observe(node, {
				childList: true,
				attributes: true,
				attributeFilter: ["data-pane", "data-pane-kept", "hidden"],
			});
			if (node === frame) break;
		}
	}
	attach();
	return () => {
		observer.disconnect();
		mount.remove();
	};
}

export function Home({ session }: { session: SessionId }) {
	const anchor = useRef<HTMLSpanElement>(null);
	const [mount] = useState(() => {
		const el = document.createElement("div");
		el.className = s.mount;
		return el;
	});
	const [chat, setChat] = useHistory(session);
	const previous = useRef(chat);
	const agent = useSessionAgent(session, []);
	const writable = agent.kind === "ready" && !!agent.held.can.send;
	const back = () => setChat(false);
	useCommand(backCommand, chat ? back : undefined);
	useLayoutEffect(() => {
		const frame = anchor.current?.closest<HTMLElement>("[data-coding-session]");
		if (frame?.dataset.codingSession !== session) return;
		return dock(frame, mount);
	}, [session, mount]);
	useLayoutEffect(() => {
		if (chat === previous.current) return;
		previous.current = chat;
		const button = mount.querySelector<HTMLButtonElement>(chat ? "[data-hub-return]" : "[data-hub-history]");
		if (!button) return;
		button.focus({ preventScroll: true });
		if (!chat) return;
		// Pi may finish mounting its native editor just after this toggle. Give
		// the user a stable keyboard return target, but never reclaim focus after
		// a click, Tab, typing, or a deliberate move to another control.
		const frame = mount.closest<HTMLElement>("[data-coding-session]");
		if (!frame) return;
		const guard = new AbortController();
		const finish = () => guard.abort();
		const options = { capture: true, signal: guard.signal };
		for (const event of ["pointerdown", "keydown", "beforeinput", "touchstart"])
			document.addEventListener(event, finish, options);
		frame.addEventListener(
			"focusin",
			(event) => {
				const next = event.target;
				if (next === button) return;
				if (
					event.relatedTarget === button &&
					next instanceof HTMLElement &&
					next.isContentEditable &&
					next.closest("[data-coding-session]") === frame
				) {
					queueMicrotask(() => {
						if (!guard.signal.aborted && document.activeElement === next && button.isConnected)
							button.focus({ preventScroll: true });
					});
				} else finish();
			},
			options,
		);
		// Allow cold workers to settle even when the first focus is deferred.
		const timer = setTimeout(finish, 1800);
		return () => {
			finish();
			clearTimeout(timer);
		};
	}, [chat, mount]);
	return (
		<>
			<span hidden ref={anchor} />
			{createPortal(
				<>
					<section
						hidden={chat}
						inert={chat}
						data-controller-session={chat ? undefined : session}
						className={s.standalone}
					>
						{writable ? (
							<Pane session={session} history={() => setChat(true)} />
						) : (
							<div className={s.readOnly}>
								{agent.kind === "loading" ? "正在读取权限…" : "当前会话只读或发送权限已变更。"}
								<button type="button" className={s.switch} data-hub-history="" onClick={() => setChat(true)}>
									查看原对话
								</button>
							</div>
						)}
					</section>
					{chat && (
						<div className={s.backBar} data-hub-original="">
							<span>原对话</span>
							<button className={s.switch} type="button" data-hub-return="" onClick={back}>
								<ArrowBackIcon />
								返回总控
							</button>
						</div>
					)}
				</>,
				mount,
			)}
		</>
	);
}
