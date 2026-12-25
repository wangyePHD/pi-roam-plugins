import type { EntryDraft, EntryId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
// Validate the boundary against committed entries, never against rendered text. Assistant
// row keys normally contain a timestamp, with an id suffix only when timestamps collide.
export function cut(rows: readonly EntryRecord[], key: string) {
	if (key === "tail") return rows;
	const matches = rows.filter((row) => {
		if (["pi.harness.input", "pi.user", "pi.sessions.chat"].includes(row.kind)) return key === `e:${row.id}`;
		const message = row.model?.[0];
		if (
			row.kind !== "pi.assistant" ||
			message?.role !== "assistant" ||
			message.content.some((c) => c.type === "toolCall")
		)
			return false;
		const base = `a:${message.timestamp}`;
		return key === base || key === `${base}:${row.id}`;
	});
	if (matches.length !== 1) return undefined;
	return rows.slice(0, rows.indexOf(matches[0]!) + 1);
}
// New conversation, new entry IDs. A missing dependency aborts the enclosing transaction.
export async function importPrefix(rows: readonly EntryRecord[], append: (draft: EntryDraft) => Promise<EntryId>) {
	const mapping = new Map<EntryId, EntryId>();
	function translated(id: EntryId) {
		const newId = mapping.get(id);
		if (newId === undefined) throw Error("Missing history dependency");
		return newId;
	}
	for (const row of rows) {
		const draft: EntryDraft = {
			kind: row.kind,
			...(row.model !== undefined ? { model: row.model } : {}),
			...(row.data !== undefined ? { data: row.data } : {}),
			...(row.head !== undefined ? { head: row.id === row.head ? "self" : translated(row.head) } : {}),
			...(row.edits ? { edits: row.edits.map((e) => ({ ...e, target: translated(e.target) })) } : {}),
		};
		mapping.set(row.id, await append(draft));
	}
}
