import {
	allow,
	bool,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	keyed,
	Locate,
	method,
	NOT_ASKED,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { RolePersons, SessionAccess, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { apply, Book, type Command, empty, refuse } from "./domain.ts";
import { Bridge, type Item, Preview, p, projects, type Source, Todos } from "./plugin.ts";

const documents = p.document("books", {
	version: 1,
	schema: Book,
	persist: true,
	keyed: true,
	initial: empty,
	checkpointWhen: () => true,
});
// A private, in-memory UI switch only. Sample rows never enter the book or tool results.
const Flag = obj({ shown: bool() });
const flags = p.document("sample-flags", {
	schema: Flag,
	version: 1,
	keyed: true,
	persist: false,
	initial: () => ({ shown: false }),
});
const Demo = p.local("sample-control", {
	version: 1,
	params: {},
	members: { flags: keyed(Flag), set: method(obj({ person: PersonId, shown: bool() })) },
});
const Store = p.local("store", {
	version: 1,
	params: {},
	members: { books: keyed(Book), run: method(obj({ person: PersonId, command: str() }), str()) },
});
type Context = Ctx<PiRoamPrincipal>;
// Never assume Private excludes inherited administrators. Check effective access for every
// person with a role anywhere in Pi, not only the session's explicitly invited members.
async function inspect(session: SessionId, person: PersonId, c: Context) {
	const population = await c.get(RolePersons, { workspace: PI_WORKSPACE });
	const people = population.persons.value;
	const members = await Promise.all(
		people.map(async (id) => ({
			id,
			access: await c.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person: id }) }),
		})),
	);
	const owner = members.find((m) => m.id === person)?.access;
	const thing = owner?.answer.value?.agentThing;
	if (!thing || !owner?.answer.value?.ticks.includes("send")) refuse("Session not available");
	const location = await c.get(Locate, { ...NOT_ASKED, workspace: session, thing });
	const located = location.located.value;
	if (located?.kind !== "ready") refuse("Session not available");
	const project = located.path.findLast((row) => row.kind === Project.name)?.workspace;
	const check = () => {
		if (
			population.state.value.kind !== "live" ||
			population.persons.value !== people ||
			members.some((m) => m.access.state.value.kind !== "live") ||
			!owner?.answer.value?.ticks.includes("send")
		)
			refuse("Access changed");
		return members.every(({ id, access }) => id === person || !access.answer.value?.ticks.includes("read"));
	};
	return { project, check };
}
export default defineFacet((host) => {
	serveSelections(host, [projects]);
	host.serve(Demo, (_, self) => {
		const docs = self.document(flags);
		return {
			flags: docs,
			set: async ({ person, shown }, c) => {
				await docs.change(
					person,
					(d) => {
						d.shown = shown;
					},
					c,
				);
				return null;
			},
		};
	});
	host.serve(
		Preview,
		(_, __, { person }, self) => {
			const demo = self.get(Demo, {});
			return {
				shown: self.derive([demo.flags.at(person)], ([v]) => v.shown),
				close: (_, c) => demo.set({ person, shown: false }, c),
			};
		},
		{
			admit: (_, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("People only")),
		},
	);
	host.serve(Store, (_, self) => {
		const books = self.document(documents);
		return {
			books,
			run: async ({ person, command }, c) => {
				let result = "";
				const commandData = JSON.parse(command) as Command;
				await books.change(
					person,
					(draft) => {
						result = JSON.stringify(apply(draft, commandData));
					},
					c,
				);
				return result;
			},
		};
	});
	host.serve(
		Todos,
		(_, __, { person }, self) => {
			const store = self.get(Store, {});
			const book = store.books.at(person);
			async function run(action: string, data: unknown, c: Context) {
				const reply = await store.run({ person, command: JSON.stringify({ action, data }) }, c);
				return JSON.parse(reply).items as Item[];
			}
			async function one(action: string, data: unknown, c: Context) {
				return (await run(action, data, c))[0]!;
			}
			return {
				list: self.derive([book], ([b]) => b.list),
				pending: self.derive([book], ([b]) => b.pending),
				grants: self.derive([book], ([b]) => b.grants),
				add: (args, c) => run("add", args, c),
				edit: (args, c) => one("edit", args, c),
				complete: (args, c) => one("complete", args, c),
				remove: (args, c) => one("remove", args, c),
				undo: (args, c) => one("undo", args, c),
				move: async (args, c) => {
					await run("move", args, c);
					return null;
				},
				decide: async (args, c) => {
					await run("decide", args, c);
					return null;
				},
				grant: async (args, c) => {
					if (args.enable && !(await inspect(args.session, person, c)).check())
						refuse("Another person can read this session");
					await run("grant", args, c);
					return null;
				},
			};
		},
		{
			admit: (_, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : deny("People only")),
		},
	);
	host.serve(
		Bridge,
		(_, __, { session }, self) => {
			const store = self.get(Store, {});
			return {
				invoke: async (args, c) => {
					if (args.session !== session || !args.entry) refuse("Invalid session");
					const { person, action, request, conversation, entry } = args;
					const { project, check } = await inspect(session, person, c);
					const source: Source = { session, conversation, entry, ...(project && { project }) };
					const exclusive = check();
					const command: Command = {
						action,
						data: JSON.parse(args.payload),
						agent: { session, request, exclusive, source },
					};
					const value = await store.run({ person, command: JSON.stringify(command) }, c);
					if (!check() && exclusive) refuse("Access changed");
					if (action === "preview") await (await c.get(Demo, {})).set({ person, shown: true }, c);
					return value;
				},
			};
		},
		{
			admit: (_, principal) =>
				constant(principal.kind === "worker" ? allow({ session: principal.session }) : deny("Workers only")),
		},
	);
});
