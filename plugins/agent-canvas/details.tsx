import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { SheetFrame } from "@earendil-works/pi-roam/v1/web";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./canvas.module.css";

/**
 * A subagent's conversation where the host has no `useOpenConversation` (a session shown outside the coding app's
 * area): the official sheet and the native Transcript, read-only around the conversation. It never stops, restarts
 * or writes anything; closing it returns to the canvas with its saved view.
 */
export function ChildSheet({
	session,
	child,
	close,
}: {
	readonly session: SessionId;
	readonly child: SubagentRow;
	readonly close: () => void;
}) {
	const { open, sheet } = useDialog(close);
	if (!open) return null;
	return (
		<SheetFrame title={child.name} onClose={sheet.close}>
			<div className={styles.sheetBody}>
				<Transcript conversation={child.conversation} session={session} />
			</div>
		</SheetFrame>
	);
}
