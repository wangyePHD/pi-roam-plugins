// A room's editor inside another plugin's panel (the sidebar's 协作室 tab): the room thing held here, drawn by the
// same RoomScreen as its thing page.
import { Button, Stack } from "@earendil-works/elanor-react";
import type { IdOf } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useThing } from "@earendil-works/pi-roam/v1/web";
import { RoomKind } from "./contract.ts";
import type { RoomPanelProps } from "./contract.web.ts";
import { ROOM_READ, RoomScreen } from "./room-screen.tsx";

export function RoomPanel({ workspace, thing, onBack }: RoomPanelProps) {
	const id = thing as IdOf<typeof RoomKind>;
	const hold = useThing(RoomKind, workspace, id, ROOM_READ);
	return (
		<Stack gap="small">
			<div>
				<Button hierarchy="tertiary" onClick={onBack}>
					← 协作室列表
				</Button>
			</div>
			{hold.kind === "ready" ? (
				<RoomScreen held={hold.held} workspace={workspace} thing={id} />
			) : hold.kind === "failed" ? (
				<ErrorLine text={hold.error} />
			) : hold.kind === "unavailable" ? (
				<span>不可用</span>
			) : null}
		</Stack>
	);
}
