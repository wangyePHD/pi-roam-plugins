// 协作室 as a header action of the coding app's left rail (its sidebar): a visible button below New/Search that opens
// the 协作室 page, listing the rooms of the place the rail is drawn from.
import { Button } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { GroupIcon, useLinks } from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { RoomApp } from "./contract.ts";
import { agentRoomPlugin } from "./plugin.ts";

/** The rail's header action ("协作室"): opens the Agent Room app at `root` (the place the rail is drawn from). */
function RoomRailButton({ root }: { readonly root: WorkspaceId; readonly model: unknown }) {
	const links = useLinks();
	return (
		<Button
			hierarchy="tertiary"
			iconStart={<GroupIcon />}
			onClick={() => links.open({ kind: "workspace", workspace: root }, { kind: "app", app: RoomApp })}
		>
			协作室
		</Button>
	);
}

export const ROOM_RAIL: CodingRailSection = {
	slot: "header",
	part: agentRoomPlugin.id("rooms"),
	order: 3,
	component: RoomRailButton,
};
