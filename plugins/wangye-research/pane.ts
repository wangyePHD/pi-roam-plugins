// One cursor per mounted session area, retained across remote reconnects. The first
// request can finish after a write, so compare with mount time, not response time.
export function paneCursor(mounted: number) {
	let last: number | undefined;
	return (json: string): boolean => {
		try {
			const { version, active, updated } = JSON.parse(json);
			if (!Number.isSafeInteger(version) || version < 0 || typeof active !== "string") return false;
			const changed = last === undefined ? Number.isSafeInteger(updated) && updated >= mounted : version > last;
			if (last === undefined || version > last) last = version;
			return changed && active !== "";
		} catch {
			return false;
		}
	};
}
