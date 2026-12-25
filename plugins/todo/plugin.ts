import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	plugin,
	Server,
	SessionId,
	type Static,
	str,
	WorkspaceId,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
export const p = plugin("tswy.todo");
const source = {
	project: opt(WorkspaceId),
	session: opt(SessionId),
	conversation: opt(ConversationKey),
	entry: opt(int({ min: 1 })),
};
export const Source = obj(source);
export type Source = Static<typeof Source>;
const title = str({ min: 1, max: 200 });
const patch = {
	title: opt(title),
	description: opt(str({ max: 8000 })),
	context: opt(str({ max: 4000 })),
	links: opt(arr(str({ max: 2048 }), { max: 20 })),
};
const draft = { ...source, ...patch, title, excerpt: opt(str({ max: 12000 })) };
export const Draft = obj(draft);
export type Draft = Static<typeof Draft>;
const id = str({ min: 1, max: 100 }),
	key = { id, version: int({ min: 1 }) };
export const Item = obj({
	...draft,
	...key,
	created: int(),
	updated: int(),
	done: int(),
	via: oneOf("manual", "selection", "agent"),
});
export type Item = Static<typeof Item>;
export const Edit = obj({ ...key, patch: obj(patch) }),
	Complete = obj({ ...key, done: bool() }),
	Remove = obj(key);
const request = str({ min: 1, max: 256 });
export const Add = obj({ request, items: arr(Draft, { min: 1, max: 30 }), via: oneOf("manual", "selection") });
export const Pending = obj({ id, session: SessionId, at: int(), items: arr(Draft), remove: opt(Remove) });
export const Todos = p.remote("personal", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: {
		list: whileFollowed(arr(Item)),
		pending: whileFollowed(arr(Pending)),
		grants: whileFollowed(arr(SessionId)),
	},
	methods: {
		add: method(Add, arr(Item)),
		edit: method(Edit, Item),
		complete: method(Complete, Item),
		remove: method(Remove, Item),
		undo: method(Remove, Item),
		move: method(obj({ id, before: str() })),
		grant: method(obj({ session: SessionId, enable: bool() })),
		decide: method(obj({ id, accept: bool() })),
	},
});
export const Call = obj({
	action: str(),
	payload: str({ max: 128000 }),
	request,
	session: SessionId,
	conversation: ConversationKey,
	entry: opt(int({ min: 1 })),
	person: PersonId,
});
export const Bridge = p.remote("bridge", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { invoke: method(Call, str()) },
});
export const projects = p.selection("project-badges", {
	kinds: [Project],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const Preview = p.remote("sample-view", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	state: { shown: whileFollowed(bool()) },
	methods: { close: method(obj({})) },
});
