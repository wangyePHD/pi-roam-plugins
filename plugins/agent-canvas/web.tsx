import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, SettingsEthernetIcon, useCommand, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import {
	SessionParts,
	type SideCommandsProps,
	sidePart,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { AgentCanvasPane } from "./canvas.tsx";
import { messages } from "./messages.ts";
import { p } from "./plugin.ts";

/** One side entry per session area: the Agent Canvas beside the conversation. */
const token = p.sidePart<undefined>("pane");
const show: Command = { id: p.id("open"), title: messages.message("open"), icon: SettingsEthernetIcon };

export default defineFacet((_host, self) => {
	collect(self, Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("title"),
			icon: SettingsEthernetIcon,
			placement: "beside",
			opens: "menu",
			tabs: "one",
			component: AgentCanvasPane,
			commands: Launch,
		}),
	]);
	command(self, show);
});

/**
 * The command and title-bar entry of a session that has a side area: the side entry itself gives the "+" menu and tab;
 * this makes the same Canvas reachable from ⌘K and the session bar without moving or touching any other part.
 */
function Launch({ open }: SideCommandsProps<undefined>) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const launch = () => open();
	useCommand(show, side === undefined ? undefined : launch);
	if (side === undefined) return null;
	return (
		<TitleBarItem id={show.id}>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton aria-label={t("open")} data-agent-canvas-open="" onClick={launch}>
							<SettingsEthernetIcon />
						</IconButton>
					}
				/>
				<Tooltip.Portal>
					<Tooltip.Positioner>
						<Tooltip.Popup>{t("open")}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
		</TitleBarItem>
	);
}
