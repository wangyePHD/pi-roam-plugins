// The list of 协作室 rooms at a place: a heading, "+ new room", and the rooms. Shared by the Agent Room app page
// (`web.tsx`) and the session's side pane (`room-side.tsx`); with `onOpen` a press opens the room in place (in the
// side pane), without it the app page links to the room's thing page.
import { Button, ButtonLink, Heading, Input, Stack, Text } from "@earendil-works/elanor-react";
import { compareNames, mayMake, PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useLinks, useMakeIn, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { RoomKind } from "./contract.ts";
import styles from "./room.module.css";

export type OpenRoom = (workspace: WorkspaceId, thing: ThingId) => void;

export function RoomLobby({ place, onOpen }: { readonly place?: WorkspaceId; readonly onOpen?: OpenRoom }) {
	const hold = useWorkspace(place ?? PI_WORKSPACE, ["info", "makes"]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable" || hold.kind === "loading") return null;
	const { info, makes } = hold.held.data;
	return (
		<Stack gap="medium">
			<div className={styles.row}>
				<Heading level={2}>协作室</Heading>
				<span className={styles.hint}>{info.name}</span>
			</div>
			{mayMake(makes, RoomKind) && <NewRoom workspace={info.workspace} onOpen={onOpen} />}
			<RoomList workspace={info.workspace} onOpen={onOpen} />
		</Stack>
	);
}

function NewRoom({ workspace, onOpen }: { readonly workspace: WorkspaceId; readonly onOpen?: OpenRoom }) {
	const make = useMakeIn();
	const links = useLinks();
	const action = useAction();
	const [name, setName] = useState("");
	const mounted = useRef(false);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	async function create() {
		const result = await action.run((ctx) =>
			make(
				workspace,
				RoomKind,
				{ name: name.trim() || `协作 ${new Date().toLocaleString("zh-CN").replaceAll("/", "-")}`, input: {} },
				ctx,
			),
		);
		if (!mounted.current || result.kind !== "done") return;
		if (onOpen) onOpen(workspace, result.value.thing);
		else links.open({ kind: "thing", workspace, thing: result.value.thing });
	}
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!action.pending) void create();
			}}
		>
			<div className={styles.row}>
				<div className={styles.flex}>
					<Input
						aria-label="协作名称"
						placeholder="协作名称（可选）"
						value={name}
						disabled={action.pending}
						onChange={(e) => setName(e.currentTarget.value)}
					/>
				</div>
				<Button hierarchy="primary" pending={action.pending} type="submit">
					+ 新建协作
				</Button>
			</div>
			<ErrorLine text={action.error} />
		</form>
	);
}

function RoomList({ workspace, onOpen }: { readonly workspace: WorkspaceId; readonly onOpen?: OpenRoom }) {
	const list = useThings(workspace, { kind: RoomKind });
	const links = useLinks();
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "unavailable" || list.kind === "loading") return null;
	if (!list.rows.length)
		return (
			<div className={styles.card}>
				<Text>还没有协作室（0 个）。新建一个后，多个成员可并行处理同一任务。</Text>
			</div>
		);
	const rows = [...list.rows].sort(compareNames);
	return (
		<Stack gap="small">
			<Text>共 {rows.length} 个协作室</Text>
			<div className={styles.grid}>
				{rows.map((row) =>
					onOpen ? (
						<Button key={row.thing} onClick={() => onOpen(workspace, row.thing)}>
							{row.name}
						</Button>
					) : (
						<ButtonLink key={row.thing} href={links.href({ kind: "thing", workspace, thing: row.thing })}>
							{row.name}
						</ButtonLink>
					),
				)}
			</div>
		</Stack>
	);
}
