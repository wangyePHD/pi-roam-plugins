import { IconButton } from "@earendil-works/elanor-react";
import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type Command, command, GroupIcon, pageHold, useCommand } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingRailActions, CodingRailRows } from "@earendil-works/pi-roam/v1/web/coding";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { SessionParts, type SideCommandsProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef } from "react";
import { CreateHost, ProjectButton, projectAction } from "./create.tsx";
import s from "./hub.module.css";
import { backCommand, Home, Side, useController } from "./main.tsx";
import { messages, p } from "./plugin.ts";
import { DirectoryMention } from "./roster.ts";

// The old sender placed a newline before its own attachment. Even with
// the chip hidden, the native timestamp spacer would occupy that empty line.
// Only remove Hub's separator in the rendered text run. Never change storage,
// user-authored mentions, or the actual message passed to the agent.
function ContextMarker({ label, total }: { label: string; total: number }) {
	const ref = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const wrap = ref.current?.closest("[data-mention-copy]");
		const previous = wrap?.previousSibling;
		if (!wrap || wrap.nextSibling || !(previous instanceof Text)) return;
		const separator = label === `项目会话 · ${total}` ? "\n" : label === "项目上下文" ? " " : undefined;
		if (!separator || !previous.data.endsWith(separator)) return;
		const original = previous.data;
		const visible = original.slice(0, -1);
		previous.data = visible;
		return () => {
			if (previous.data === visible) previous.data = original;
		};
	}, [label, total]);
	return <span ref={ref} hidden aria-hidden="true" className={s.contextMarker} />;
}
const token = p.sidePart<undefined>("pane");
const show: Command = { id: p.id("open"), title: messages.message("open"), icon: GroupIcon };
function Launch({ open, session }: SideCommandsProps<undefined>) {
	const controller = useController(session);
	useCommand(show, controller ? undefined : () => open());
	if (controller) return <Home key={session} session={session} />;
	if (controller === undefined) return null;
	return (
		<TitleBarItem id={show.id}>
			<IconButton data-hub-open="" aria-label="会话总控" title="会话总控" onClick={() => open()}>
				<GroupIcon />
			</IconButton>
		</TitleBarItem>
	);
}
export default defineFacet((_host, self) => {
	collect(self, Translations, messages.translations);
	// A Hub directory is context, not an @-address typed by the person.
	// Use the mention renderer so this also works for existing transcript entries.
	mentionType(self, DirectoryMention, {
		icon: GroupIcon,
		title: messages.message("directory"),
		chip: ({ place, label, subject }) =>
			place === "transcript" ? <ContextMarker label={label} total={subject.total} /> : <span>@{label}</span>,
		dragText: () => "",
	});
	pageHold(self, CreateHost);
	self.contribute(CodingRailRows, [{ kind: Project.name, line: ProjectButton }]);
	self.contribute(CodingRailActions, [projectAction]);
	command(self, backCommand);
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("title"),
			icon: GroupIcon,
			opens: "menu",
			placement: "beside",
			tabs: "one",
			keepMounted: true,
			component: Side,
			commands: Launch,
		}),
	]);
	command(self, show);
});
