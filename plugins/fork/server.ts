import { defineFacet, MyMarks, sessionOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { admitOwner, callerKey, ServerRuntime, SessionAccess, serveMarks } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Branches, origin, problem, Transfer } from "./plugin.ts";
export default defineFacet((host) => {
	serveMarks(host, [origin]);
	host.serve(
		Branches,
		(_, person, _grant, self) => {
			const runtime = self.registry(ServerRuntime),
				caller = callerKey(person);
			return {
				async create({ session, title, ...point }, ctx) {
					const source = await ctx.get(Workspace, { workspace: session });
					const { parent, opensWith, kind } = source.info.value;
					if (!parent || kind !== SessionWorkspace.name || !title.trim()) throw problem("denied");
					const project = withTicks(await ctx.get(Workspace, { workspace: parent }), "make");
					if (!project) throw problem("denied");
					const access = await ctx.get(SessionAccess, { session, callerKey: caller });
					const canRead = () => access.answer.value?.ticks.includes("read");
					if (!canRead()) throw problem("denied");
					const { entries, last, model, location, compaction } = await runtime.value.host.root(
						async (root) => (await root.get(Transfer, { session })).read(point, root),
						ctx,
					);
					if (!canRead() || source.info.value.parent !== parent) throw problem("denied");
					const { workspace } = await project.makeWorkspace(
						{
							kind: SessionWorkspace.name,
							name: title.trim(),
							input: {
								shared: false,
								nameFromFirstMessage: false,
								model,
								location: location ? { kind: "folder", location } : null,
								opensWith: opensWith?.kind === "view" ? opensWith.view : null,
							},
						},
						ctx,
					);
					const target = sessionOf(workspace);
					try {
						if (!location || compaction !== undefined) {
							const dest = await ctx.get(SessionAccess, { session: target, callerKey: caller });
							const thing = dest.answer.value?.agentThing;
							const agent =
								thing && withTicks(await ctx.get(AgentKind.contract, { workspace, thing }), "configure");
							if (!agent) throw problem("denied");
							if (!location) await agent.moveLocation({ location: null }, ctx);
							if (compaction !== undefined)
								await agent.setCompaction({ conversation: ROOT_MAIN, compaction }, ctx);
						}
						if (opensWith?.kind === "app") {
							const place = withTicks(await ctx.get(Workspace, { workspace }), "rename");
							if (!place) throw problem("denied");
							await place.setOpensWith({ opensWith }, ctx);
						}
						if (!canRead()) throw problem("denied");
						if (entries.length)
							await runtime.value.host.root(
								async (root) => (await root.get(Transfer, { session: target })).write({ entries }, root),
								ctx,
							);
						const marks = await ctx.get(MyMarks, {});
						await marks.set({ workspace, row: workspace, mark: origin.name, value: `${session}:${last}` }, ctx);
					} catch {
						throw problem("partial");
					}
					return target;
				},
			};
		},
		{ admit: admitOwner },
	);
});
