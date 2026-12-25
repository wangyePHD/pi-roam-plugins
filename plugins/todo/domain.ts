import {
	arr,
	bool,
	checkValue,
	int,
	obj,
	oneOf,
	opt,
	PluginError,
	SessionId,
	type Static,
	str,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { Add, Complete, Draft, Edit, Item, Pending, p, Remove, type Source } from "./plugin.ts";
export const Book = obj({
	list: arr(Item),
	trash: arr(obj({ item: Item, index: int(), at: int() })),
	pending: arr(Pending),
	grants: arr(SessionId),
	receipts: arr(obj({ request: str(), ids: arr(str()), pending: bool() })),
});
export type Book = Static<typeof Book>;
export const empty = (): Book => ({ list: [], trash: [], grants: [], pending: [], receipts: [] });
export function refuse(reason: string): never {
	throw new PluginError(p.id("refused"), reason);
}
const Move = obj({ id: str(), before: str() }),
	Grant = obj({ session: SessionId, enable: bool() }),
	Decision = obj({ id: str(), accept: bool() }),
	Batch = obj({ items: arr(Draft, { min: 1, max: 30 }) }),
	Filter = obj({ query: opt(str({ max: 500 })), status: opt(oneOf("open", "done", "all")), project: opt(str()) }),
	Get = obj({ id: str() });
export type Command = {
	action: string;
	data: unknown;
	agent?: { session: SessionId; request: string; exclusive: boolean; source: Source };
};
function clean(d: Draft): Draft {
	const title = d.title.trim();
	if (!title) refuse("Empty title");
	for (const link of d.links ?? []) {
		if (!/^https?:\/\//i.test(link) || !URL.canParse(link)) refuse("Expected an http(s) URL");
	}
	return { ...d, title };
}
// Mutate only a private transaction draft. The order of IDs in the list is the order on screen.
export function apply(book: Book, { action, data, agent }: Command, now = Date.now()) {
	const read = <T>(schema: import("@earendil-works/pi-roam/v1").Schema<T>) => {
		if (checkValue(schema, data)) refuse("Invalid task fields");
		return data as T;
	};
	const direct = agent?.exclusive && book.grants.includes(agent.session);
	if (agent && !direct && action !== "add")
		refuse("Personal tasks unavailable. Authorize a session only you can read from the Todo sidebar.");
	if (agent && action === "preview") return { items: [] };
	if (agent && !["get", "list", "add", "edit", "complete", "remove"].includes(action)) refuse("Unsupported tool");
	const find = (id: string, version?: number) => {
		const item = book.list.find((i) => i.id === id);
		if (!item || (version !== undefined && version !== item.version))
			refuse("Task absent or changed. Refresh first.");
		return item;
	};
	const erase = (key: Static<typeof Remove>) => {
		const item = find(key.id, key.version);
		const index = book.list.indexOf(item);
		book.list.splice(index, 1);
		book.trash.unshift({ item, index, at: now });
		book.trash = book.trash.filter((x) => now - x.at < 300000).slice(0, 30);
		book.pending = book.pending.filter((r) => r.remove?.id !== item.id);
		return item;
	};
	const insert = (items: Draft[], via: Item["via"]) =>
		items.map((d) => {
			const existing = book.list.find(
				(i) =>
					!i.done &&
					i.project === d.project &&
					i.title.toLowerCase() === d.title.toLowerCase() &&
					(via === "agent" || i.session === d.session) &&
					i.excerpt === d.excerpt &&
					i.description === d.description &&
					i.context === d.context &&
					JSON.stringify(i.links ?? []) === JSON.stringify(d.links ?? []),
			);
			if (existing) return existing;
			const item: Item = { ...d, id: uuidv7(), version: 1, created: now, updated: now, done: 0, via };
			book.list.push(item);
			return item;
		});
	const request = agent
		? `agent:${agent.session}:${agent.request}`
		: action === "add"
			? `ui:${read(Add).request}`
			: undefined;
	const old = request && book.receipts.find((r) => r.request === request);
	if (old)
		return (agent && !direct) || old.pending
			? { pending: true }
			: { items: book.list.filter((i) => old.ids.includes(i.id)) };
	function result(items: Item[], pending = false) {
		if (request) {
			book.receipts.push({ request, ids: items.map((i) => i.id), pending });
			if (book.receipts.length > 1024) book.receipts.shift();
		}
		return pending ? { pending: true } : { items };
	}
	function propose(items: Draft[], remove?: Static<typeof Remove>) {
		if (!agent || book.pending.length >= 32) refuse("Review pending tasks first");
		book.pending.push({ id: uuidv7(), session: agent.session, at: now, items, ...(remove && { remove }) });
		return result([], true);
	}
	switch (action) {
		case "grant": {
			const { session, enable } = read(Grant);
			book.grants = book.grants.filter((s) => s !== session);
			if (enable) book.grants.push(session);
			return {};
		}
		case "decide": {
			const { id, accept } = read(Decision);
			const proposal = book.pending.find((x) => x.id === id);
			if (!proposal) refuse("No longer pending");
			book.pending = book.pending.filter((x) => x.id !== id);
			if (accept) {
				if (proposal.remove) erase(proposal.remove);
				else insert(proposal.items, "agent");
			}
			return {};
		}
		case "add": {
			if (!agent) {
				const { items, via } = read(Add);
				return result(insert(items.map(clean), via));
			}
			const items = read(Batch).items.map(({ title, description, context, links }) =>
				clean({
					...agent.source,
					title,
					...(description && { description }),
					...(context && { context }),
					...(links && { links }),
				}),
			);
			if (!direct) return propose(items);
			return result(insert(items, "agent"));
		}
		case "edit": {
			const { id, version, patch } = read(Edit);
			const item = find(id, version);
			Object.assign(item, clean({ ...item, ...patch }), { version: version + 1, updated: now });
			return result([item]);
		}
		case "complete": {
			const { id, version, done } = read(Complete);
			const item = find(id, version);
			item.done = done ? now : 0;
			item.updated = now;
			item.version++;
			return result([item]);
		}
		case "remove": {
			const key = read(Remove);
			if (agent) {
				find(key.id, key.version);
				return propose([], key);
			}
			return result([erase(key)]);
		}
		case "undo": {
			const { id, version } = read(Remove);
			const saved = book.trash.find((x) => x.item.id === id && x.item.version === version);
			if (!saved || now - saved.at > 300000) refuse("Undo expired");
			book.trash = book.trash.filter((x) => x.item.id !== id);
			const item = { ...saved.item, version: version + 1, updated: now };
			book.list.splice(saved.index, 0, item);
			return result([item]);
		}
		case "move": {
			const { id, before } = read(Move);
			if (id === before) return {};
			const item = find(id);
			book.list.splice(book.list.indexOf(item), 1);
			book.list.splice(before ? book.list.indexOf(find(before)) : book.list.length, 0, item);
			return {};
		}
		case "get":
			return { items: [find(read(Get).id)] };
		case "list": {
			const { project, status = "open", query = "" } = read(Filter);
			const rows = book.list.filter(
				(i) =>
					(!project || i.project === project) &&
					(status === "all" || !!i.done === (status === "done")) &&
					[i.title, i.context, i.description].join(" ").toLowerCase().includes(query.toLowerCase()),
			);
			return {
				total: rows.length,
				items: rows.slice(0, 100).map(({ id, title, done, version, project }) => ({
					id,
					title,
					done,
					version,
					...(project && { project }),
				})),
			};
		}
		default:
			refuse("Unknown action");
	}
}
