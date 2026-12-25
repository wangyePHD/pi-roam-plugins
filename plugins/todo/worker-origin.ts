import { forbidden, type PersonId } from "@earendil-works/pi-roam/v1";
import { inputAuthor, inputChat } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, type EntryId, LiveDoc, type Tx } from "@earendil-works/pi-roam/v1/worker";

function ambiguous(): never {
	throw forbidden(
		"Personal tasks need a current, unambiguous request from one person. Ask them to send a new message directly.",
	);
}

/** Read run boundaries and committed entries together. Never consult queued text, sender markup, or a previous run. */
export async function runOrigin(
	tx: Pick<Tx, "doc" | "entry" | "submission" | "conversation">,
	conversationId: ConversationId,
) {
	const conversation = await tx.conversation(conversationId);
	if (!conversation || conversation.owner !== undefined) return ambiguous();
	const { run } = await tx.doc(LiveDoc, conversationId);
	const first = run?.first;
	if (first === undefined || run?.afterRun || !run?.inputs.length || first <= (conversation.parent?.at ?? 0))
		return ambiguous();
	// A continued failure may retain a previous run's first entry. Only actual placed
	// input submissions, not a continue or arbitrary passive writes, identify the caller.
	let source: { person: PersonId; entry: EntryId } | undefined;
	for (const id of run.inputs) {
		const input = await tx.submission(id);
		if (
			input?.type !== "input" ||
			input.status !== "placed" ||
			input.conversationId !== conversationId ||
			input.entry < first
		)
			return ambiguous();
		const record = await tx.entry(input.entry);
		if (
			!record ||
			record.conversationId !== conversationId ||
			!record.model?.some((message) => message.role === "user")
		)
			return ambiguous();
		const author = inputAuthor(record);
		if (
			author?.kind !== "person" ||
			!author.person ||
			inputChat(record) ||
			(source && source.person !== author.person)
		)
			return ambiguous();
		if (!source || record.id > source.entry) source = { person: author.person, entry: record.id };
	}
	return source ?? ambiguous();
}
