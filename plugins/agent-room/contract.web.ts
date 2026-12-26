// The agent room plugin's page-side names: its component token for another plugin's page (the sidebar panel) to draw a
// room's editor in place, and its old side-entry token.
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The plugin's names on the page. */
const roomWeb = plugin("wangye.agent-room");

/** What `RoomPanelToken` takes: the room (a `wangye.agent-room.room` thing) and where "back to the list" goes. */
export type RoomPanelProps = {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly onBack: () => void;
};

/** A room's editor (task, folder, members, start/stop) drawn inside any host's panel: contributed to `Components`. */
export const RoomPanelToken = roomWeb.component<RoomPanelProps>("room-panel");

/** 协作室, a side entry of a session (`~side/wangye.agent-room.pane`). */
export const RoomPane = roomWeb.sidePart<undefined>("pane");
