// An input's key handler must leave Enter, arrows and Escape to the input method while Chinese, Japanese or Korean
// text is being composed: the Enter that picks a candidate inserts the candidate into the field and must not submit,
// move the list or close a panel. WebKit (the desktop app's engine) can deliver the Enter right after
// `compositionend`, so the guard also covers the instant after a composition ends.

import { useMemo, useRef } from "react";

/** How long after a composition ends its last Enter is still taken as the input method's. */
const AFTER_MS = 80;

export type ImeGuard = {
	/** Whether a key event is the input method's: mid-composition, marked 229, or the Enter just after a commit. */
	readonly composing: (event: { readonly nativeEvent: KeyboardEvent }) => boolean;
	/** Handlers to spread on the input. */
	readonly handlers: {
		readonly onCompositionStart: () => void;
		readonly onCompositionEnd: () => void;
	};
};

export function useImeGuard(): ImeGuard {
	const composing = useRef(false);
	const endedAt = useRef(0);
	return useMemo(
		() => ({
			composing: (event) =>
				composing.current ||
				event.nativeEvent.isComposing ||
				event.nativeEvent.keyCode === 229 ||
				Date.now() - endedAt.current < AFTER_MS,
			handlers: {
				onCompositionStart: () => {
					composing.current = true;
				},
				onCompositionEnd: () => {
					composing.current = false;
					endedAt.current = Date.now();
				},
			},
		}),
		[],
	);
}
