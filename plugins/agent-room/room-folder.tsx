import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { useComponent, useThings } from "@earendil-works/pi-roam/v1/web";
import { FolderPicker } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useRef, useState } from "react";
import styles from "./room.module.css";
import { Icon } from "./room-roster.tsx";

// The harness processes run on ThisDevice. Never select a path belonging to another machine.
export function RoomFolder({
	workspace,
	cwd,
	pick,
	close,
}: {
	workspace: WorkspaceId;
	cwd: string;
	pick: (path: string) => void;
	close: () => void;
}) {
	const Picker = useComponent(FolderPicker);
	const devices = useThings(workspace, { kind: ThisDevice });
	const machine = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;
	const [home, setHome] = useState(false);
	const back = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const previous = document.activeElement;
		back.current?.focus();
		return () => {
			if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
		};
	}, []);
	return (
		<div className={styles.drawer} role="dialog" aria-modal="true" aria-label="选择工作目录">
			<div className={styles.drawerHead}>
				<button type="button" ref={back} className={styles.btn} aria-label="取消选择目录" onClick={close}>
					<Icon name="back" />
				</button>
				选择工作目录
				<span className={styles.space} />
				<button type="button" className={styles.btn} onClick={close}>
					取消
				</button>
			</div>
			<div className={`${styles.scroll} ${styles.folderPicker}`}>
				{devices.kind === "loading" ? (
					"正在连接本机…"
				) : devices.kind === "failed" ? (
					<span role="alert">{devices.error}</span>
				) : !Picker || !machine ? (
					<span role="alert">无法浏览本机文件夹，请在设置中手动输入路径。</span>
				) : (
					<>
						{cwd.trim() && !home && (
							<button className={styles.btn} type="button" onClick={() => setHome(true)}>
								从主目录重新浏览
							</button>
						)}
						<Picker
							key={home ? "home" : "cwd"}
							frame="inline"
							workspace={workspace}
							machine={machine}
							start={home ? "" : cwd.trim()}
							onPick={pick}
							onClose={close}
						/>
					</>
				)}
			</div>
		</div>
	);
}
