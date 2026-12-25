import { Composer, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { type Command, command, ForumIcon, plugin, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	composerPart,
	type SessionPartProps,
	SessionParts,
	type SideCommandsProps,
	sidePart,
	type TextSourceProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useLayoutEffect, useRef } from "react";
import { messages } from "./messages.ts";
import { MainInsert, Pane, useDiscardOnRevocation, usePrefill } from "./pane.tsx";
import { p } from "./plugin.ts";
import { settings } from "./settings.tsx";

const token = plugin("tswy.side-chat").sidePart<undefined>("pane");
const show: Command = { id: p.id("open"), title: messages.message("open"), icon: ForumIcon };

export default defineFacet((_host, self) => {
	collect(self, Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("title"),
			icon: ForumIcon,
			placement: "grouped",
			opens: "open",
			keepMounted: true,
			component: Pane,
			commands: Launch,
		}),
	]);
	command(self, show);
	composerPart(self, {
		slot: "suggestions",
		part: p.id("slash"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("title"), source: SideSource },
	});
	// 'below' mounts even on phones where excess control buttons hide inside More.
	composerPart(self, { slot: "below", part: p.id("insert"), component: MainControls });
	settings(self);
});

// DOM is only consulted at a user's press. Missing/changed markup means no selection, never a page-wide fallback.
export function selectedText(frame: Element | null): string {
	const selection = frame?.ownerDocument.getSelection();
	if (!frame || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return "";
	const range = selection.getRangeAt(0);
	const node = range.startContainer;
	const body = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(
		"[data-transcript-markdown],[data-transcript-user]",
	);
	if (
		!body ||
		!body.contains(range.endContainer) ||
		body.closest("[data-coding-session]") !== frame ||
		!body.closest('[data-pane-body][data-pane="transcript"],[data-coding-strip-body="transcript"]') ||
		body.closest("[data-pane-kept],[hidden],[inert]")
	)
		return "";
	return selection.toString().trim();
}

function Launch({ session, conversation, open }: SideCommandsProps<undefined>) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const access = useSessionAgent(session, []);
	const allowed = !!side && access.kind === "ready" && access.held.can.send !== undefined;
	useDiscardOnRevocation(
		session,
		conversation,
		access.kind === "unavailable" || (access.kind === "ready" && !access.held.can.send),
	);
	const marker = useRef<HTMLSpanElement>(null);
	const prefill = usePrefill(session, conversation);
	const launch = () => {
		const selected = selectedText(marker.current?.closest("[data-coding-session]") ?? null);
		prefill(selected);
		open();
	};
	useCommand(show, allowed ? launch : undefined);
	if (!allowed) return null;
	return (
		<>
			<span hidden ref={marker} />
			<TitleBarItem id={show.id}>
				<Tooltip.Root>
					<Tooltip.Trigger
						render={
							<IconButton
								aria-label={t("open")}
								onPointerDown={keepSelection}
								onMouseDown={keepSelection}
								onClick={launch}
							>
								<ForumIcon />
							</IconButton>
						}
					/>
					<Tooltip.Portal>
						<Tooltip.Positioner>
							<Tooltip.Popup>{t("tip")}</Tooltip.Popup>
						</Tooltip.Positioner>
					</Tooltip.Portal>
				</Tooltip.Root>
			</TitleBarItem>
		</>
	);
}
function keepSelection(event: { preventDefault(): void }) {
	event.preventDefault();
}

function SideSource({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const hint = t("open");
	const enabled = !!side && !!where.session && where.conversation !== undefined;
	useEffect(() => {
		const score = rankLabel(query, "side");
		report({
			query,
			done: true,
			items: enabled && score > 0 ? [{ key: "side", label: "side", hint, score, insert: "/side " }] : [],
		});
	}, [query, report, hint, enabled]);
	return null;
}
function MainControls(props: ComposerButtonProps) {
	const { session, conversation } = props.where;
	return (
		<>
			<MainInsert {...props} />
			{session && conversation !== undefined && <Slash session={session} conversation={conversation} />}
		</>
	);
}
function Slash({ session, conversation }: SessionPartProps) {
	const marker = useRef<HTMLSpanElement>(null);
	const actions = Composer.useActions();
	const side = useSessionSide();
	const main = useMainConversation(session);
	const access = useSessionAgent(session, []);
	const allowed =
		main.kind === "ready" && main.main === conversation && access.kind === "ready" && !!access.held.can.send;
	const prefill = usePrefill(session, conversation);
	// Completions insert text only. Scope the submit bridge to this composer, never the page.
	useLayoutEffect(() => {
		const panel = marker.current?.closest("[data-composer-below]")?.previousElementSibling;
		if (!side || !(panel instanceof HTMLElement) || !panel.matches("[data-composer]")) return;
		const run = (event: Event) => {
			const value = actions.getValue();
			const text = value[0];
			if (typeof text !== "string" || !/^\/side(?:\s|$)/.test(text)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (!allowed || value.length !== 1) return;
			if (!actions.insert("", { at: { start: 0, end: text.length } })) return;
			prefill(text.slice(5).trim(), true);
			side.open(token);
		};
		const key = (e: KeyboardEvent) => {
			if (
				e.key !== "Enter" ||
				e.shiftKey ||
				e.isComposing ||
				e.keyCode === 229 ||
				e.defaultPrevented ||
				!(e.target instanceof Element) ||
				!e.target.closest("[data-message]:not([data-composing])")
			)
				return;
			run(e);
		};
		const click = (e: MouseEvent) => {
			if (e.target instanceof Element && e.target.closest("[data-composer-send],button[type=submit]")) run(e);
		};
		panel.addEventListener("keydown", key, true);
		panel.addEventListener("click", click, true);
		panel.addEventListener("submit", run, true);
		return () => {
			panel.removeEventListener("keydown", key, true);
			panel.removeEventListener("click", click, true);
			panel.removeEventListener("submit", run, true);
		};
	}, [actions, allowed, prefill, side]);
	return <span hidden ref={marker} />;
}
