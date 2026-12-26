import { ButtonLink } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, Translations } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	appView,
	Components,
	componentOf,
	GroupIcon,
	HostedView,
	homePath,
	thingPage,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { type HomeTileProps, homePart, type PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { RoomApp, RoomKind } from "./contract.ts";
import { RoomPanelToken } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { agentRoomPlugin } from "./plugin.ts";
import styles from "./room.module.css";
import { RoomLobby } from "./room-lobby.tsx";
import { RoomPanel } from "./room-panel.tsx";
import { ROOM_RAIL } from "./room-rail.tsx";
import { ROOM_READ, RoomScreen } from "./room-screen.tsx";

const view = agentRoomPlugin.view("room");

// 协作室's tile on Home (beside Coding): a few agents' dots on the brand's pixel grid.
const ROOM_GLYPH: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 0, "coral"],
		[0, 4, "yellow"],
		[1, 2, "blue"],
		[2, 0, "yellow"],
		[2, 4, "cyan"],
		[3, 2, "coral"],
		[4, 0, "blue"],
		[4, 4, "cyan"],
	],
};

function RoomTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("kindTitle");
	useLayoutEffect(() => {
		onTile({ title, glyph: ROOM_GLYPH, path: homePath([], RoomApp) });
	}, [onTile, title]);
	return null;
}

export default defineFacet((_host, self) => {
	const title = messages.message("kindTitle");
	appView(self, { id: RoomApp, title, icon: GroupIcon, component: Rooms });
	thingPage(self, RoomKind, {
		title,
		icon: GroupIcon,
		views: [{ id: view, title, area: "main", component: RoomScreen, read: ROOM_READ }],
	});
	homePart(self, { slot: "tile", part: agentRoomPlugin.id("room-tile"), component: RoomTile });
	// 协作室: a visible header action in the coding app's left rail, opening the rooms page.
	self.contribute(CodingRailSections, [ROOM_RAIL]);
	self.contribute(Components, [componentOf(RoomPanelToken, RoomPanel)]);
	self.contribute(Translations, messages.translations);
});

function Rooms({ path, focus, route }: AppProps) {
	const links = useLinks();
	const workspace = path.at(-1)?.workspace;
	return (
		<div className={styles.page}>
			<div className={focus?.kind === "thing" ? styles.host : styles.inner}>
				{focus?.kind === "thing" && workspace !== undefined ? (
					<>
						<div>
							<ButtonLink
								hierarchy="tertiary"
								href={links.href({ kind: "workspace", workspace }, { kind: "app", app: RoomApp })}
							>
								← 协作列表
							</ButtonLink>
						</div>
						<HostedView
							target={focus}
							piece={route.inner}
							onPiece={(piece, how) =>
								how === "push" ? route.go(undefined, piece) : route.replace(undefined, piece)
							}
						/>
					</>
				) : (
					<RoomLobby key={workspace} place={workspace ?? PI_WORKSPACE} />
				)}
			</div>
		</div>
	);
}
