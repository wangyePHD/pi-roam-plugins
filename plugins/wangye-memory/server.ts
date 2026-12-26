import {
	allow,
	BACKGROUND_CONTEXT,
	constant,
	contribute,
	defineFacet,
	deny,
	method,
	obj,
	PI_WORKSPACE,
	SessionId,
	str,
	untilAborted,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { admitOwner, People, RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Device } from "./device.ts";
import { Board, Bridge, Library, p } from "./plugin.ts";
import { projectSlug } from "./project.ts";
import type { Command, Result } from "./types.ts";

const store = p.local("store", {
	version: 1,
	params: {},
	members: {
		library: method(obj({ json: str(), person: str() }), obj({ json: str() })),
		run: method(obj({ json: str(), session: SessionId, person: str() }), obj({ json: str() })),
	},
});
const result = (r: Result) => ({ json: JSON.stringify(r) });
const denied = result({ items: [], enabled: false, error: "仅限单人 Pi 的所有者会话" });
export default defineFacet((host) => {
	contribute(host, p.id("scheduler"), (self) => {
		self.get(store, {});
		return {};
	});
	host.serve(store, (_, self) => {
		const runtime = self.registry(ServerRuntime);
		const people = self.get(People, {});
		const roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons;
		let device: Device | undefined;
		function initialize(owner: string) {
			const allowed = () => roles.value.length === 1 && roles.value[0] === owner;
			if (!allowed()) return;
			if (!device) {
				device = new Device(runtime.value.home, owner, allowed);
				device.checkSession = async (session, project) =>
					runtime.value.host.root(async (root) => {
						if (!allowed()) return false;
						const here = await root.get(Workspace, { workspace: session as SessionId });
						try {
							const start = here.info.value;
							if (!start.present || start.kind !== SessionWorkspace.name) return false;
							let at = start.parent;
							for (let i = 0; at && i < 64; i++) {
								const parent = await root.get(Workspace, { workspace: at });
								try {
									const info = parent.info.value;
									if (!info.present) return false;
									if (info.kind === Project.name)
										return (
											at === project &&
											here.info.value.present &&
											here.info.value.parent === start.parent &&
											allowed()
										);
									at = info.parent;
								} finally {
									parent.release();
								}
							}
							return false;
						} finally {
							here.release();
						}
					}, BACKGROUND_CONTEXT);
				device.start();
			}
			return device;
		}
		self.onLive(async (ctx) => {
			const owner = (await people.owner({}, ctx)).person;
			try {
				initialize(owner);
				await untilAborted(ctx);
			} finally {
				device?.stop();
			}
		});
		return {
			library: async ({ json, person }, ctx) => {
				const owner = (await people.owner({}, ctx)).person;
				const safe = () => person === owner && roles.value.length === 1 && roles.value[0] === owner;
				if (!safe() || json.length > 12000) return denied;
				try {
					const service = initialize(owner);
					if (!service) return denied;
					const snapshot = service.library(JSON.parse(json));
					if (!snapshot.groups) return { json: JSON.stringify(snapshot) };
					const groups = await runtime.value.host.root(async (root) => {
						const out = [];
						for (const { binding, ids } of snapshot.groups ?? []) {
							const names = new Set<string>();
							for (const id of ids) {
								if (!safe()) throw Error();
								try {
									const ref = await root.get(Workspace, { workspace: id as WorkspaceId });
									try {
										const info = ref.info.value;
										if (info.present && info.kind === Project.name && info.name) names.add(info.name);
									} finally {
										ref.release();
									}
								} catch {
									/* Unavailable local project: keep portable binding. */
								}
							}
							out.push({ binding, name: [...names].join(" / ") || binding });
						}
						return out;
					}, ctx);
					return safe() ? { json: JSON.stringify({ ...snapshot, groups }) } : denied;
				} catch {
					return result({ items: [], enabled: false, error: "记忆中心读写失败，请刷新后重试" });
				}
			},
			run: async ({ session, person, json }, ctx) => {
				if (json.length > 30000) return denied;
				const worker = !person;
				let c: Command;
				try {
					c = JSON.parse(json);
				} catch {
					return denied;
				}
				const owner = (await people.owner({}, ctx)).person;
				const safe = () => roles.value.length === 1 && roles.value[0] === owner;
				if (!safe() || (worker ? c?.id : person) !== owner) return denied;
				return runtime.value.host.root(async (root) => {
					const here = await root.get(Workspace, { workspace: session });
					try {
						const info = here.info.value;
						if (!info.present || info.kind !== SessionWorkspace.name) return denied;
						let project: WorkspaceId | null = null;
						let at = info.parent;
						for (let i = 0; at && i < 64; i++) {
							const parent = await root.get(Workspace, { workspace: at });
							try {
								const ancestor = parent.info.value;
								if (!ancestor.present) return denied;
								if (ancestor.kind === Project.name) {
									project = at;
									break;
								}
								at = ancestor.parent;
							} finally {
								parent.release();
							}
						}
						const place = { session, project, worker };
						const valid = () => safe() && here.info.value.present && here.info.value.parent === info.parent;
						try {
							const service = initialize(owner);
							if (!service || !valid()) return denied;
							if (project && !service.known(project)) {
								const candidate = await projectSlug(root, project);
								if (!valid()) return denied;
								service.identify(project, candidate);
							}
							const r = await service.run(place, c, valid);
							return valid() ? result(r) : denied;
						} catch {
							return result({ items: [], enabled: false, error: "记忆目录或事件读写失败，请检查权限后刷新" });
						}
					} finally {
						here.release();
					}
				}, ctx);
			},
		};
	});
	host.serve(
		Library,
		(_, who, __, self) => {
			const s = self.get(store, {});
			return {
				run: ({ json }, ctx) =>
					who.kind === "person" ? s.library({ json, person: who.person }, ctx) : Promise.resolve(denied),
			};
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		Board,
		({ session }, who, _, self) => {
			const s = self.get(store, {});
			return {
				run: ({ json }, ctx) =>
					who.kind === "person" ? s.run({ session, person: who.person, json }, ctx) : Promise.resolve(denied),
			};
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		Bridge,
		({ session }, _, __, self) => {
			const s = self.get(store, {});
			return { run: ({ json }, ctx) => s.run({ session, person: "", json }, ctx) };
		},
		{
			admit: ({ session }, who) =>
				constant(who.kind === "worker" && who.session === session ? allow({}) : deny("Worker only")),
			untraced: true,
		},
	);
});
