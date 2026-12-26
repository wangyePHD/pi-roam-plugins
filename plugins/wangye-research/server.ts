import {
	allow,
	constant,
	defineFacet,
	deny,
	PI_WORKSPACE,
	type SessionId,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, People, RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Dashboard, Publisher } from "./plugin.ts";
import { ResearchStore } from "./store.ts";
import type { Snapshot } from "./types.ts";

const serialize = (v: unknown) => ({ json: JSON.stringify(v) });
const refused = serialize({ error: "仅限单人环境的当前会话" });
export default defineFacet((host) => {
	let store: ResearchStore | undefined;
	const recent = new Map<SessionId, { active: string; version: number; updated: number }>();
	function run(home: string, session: SessionId, json: string, worker: boolean) {
		try {
			if (typeof json !== "string" || json.length > 3000000)
				return serialize({ error: "请求过大，请使用本地文件源" });
			const cmd = JSON.parse(json);
			if (!cmd || typeof cmd !== "object" || Array.isArray(cmd)) return refused;
			if (!worker && !["status", "list", "remove", "show"].includes(cmd.op)) return refused;
			if (cmd.op === "status" && recent.has(session)) return serialize(recent.get(session));
			store ??= new ResearchStore(home);
			const snapshot: Snapshot = store.run(session, cmd.op === "status" ? { op: "list" } : cmd);
			const changed = !["status", "read", "list"].includes(cmd.op);
			const status = {
				active: snapshot.active,
				version: snapshot.version,
				updated: changed ? Date.now() : (recent.get(session)?.updated ?? 0),
			};
			if (recent.size >= 1024 && !recent.has(session)) recent.delete(recent.keys().next().value!);
			recent.set(session, status);
			if (cmd.op === "status") return serialize(status);
			if (!worker) return serialize(snapshot);
			const b = snapshot.boards.find((i) => i.id === (cmd.id ?? snapshot.active));
			if (cmd.op === "read") {
				if (!b) return serialize({ error: "看板不存在" });
				const encoded = serialize(b);
				if (encoded.json.length > 24000)
					return serialize({
						id: b.id,
						title: b.title,
						revision: b.revision,
						truncated: true,
						blocks: b.blocks.map(({ title, kind }, index) => ({ index, title, kind })),
					});
				return encoded;
			}
			if (cmd.op === "list")
				return serialize({
					...status,
					boards: snapshot.boards.map(({ id, title, blocks, revision }) => ({
						id,
						title,
						revision,
						count: blocks.length,
					})),
				});
			return serialize({ ...status, id: cmd.id, revision: b?.revision, count: b?.blocks.length });
		} catch (e) {
			return serialize({
				error:
					e instanceof Error && !(e instanceof SyntaxError) && !("code" in e)
						? e.message.slice(0, 180)
						: "无法读取或写入看板，请检查参数和存储权限",
			});
		}
	}
	host.serve(
		Dashboard,
		({ session }, who, _, self) => {
			const runtime = self.registry(ServerRuntime),
				roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons,
				here = self.get(Workspace, { workspace: session }),
				people = self.get(People, {});
			return {
				run: async ({ json }, ctx) => {
					const owner = (await people.owner({}, ctx)).person;
					const info = here.info.value;
					return who.kind === "person" &&
						who.person === owner &&
						info.present &&
						info.kind === SessionWorkspace.name &&
						roles.value.length === 1 &&
						roles.value[0] === owner
						? run(runtime.value.home, session, json, false)
						: refused;
				},
			};
		},
		{ admit: admitOwner, untraced: true },
	);
	host.serve(
		Publisher,
		({ session }, who, _, self) => {
			const runtime = self.registry(ServerRuntime),
				roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons,
				here = self.get(Workspace, { workspace: session }),
				people = self.get(People, {});
			return {
				run: async ({ json }, ctx) => {
					const owner = (await people.owner({}, ctx)).person;
					const info = here.info.value;
					return who.kind === "worker" &&
						who.session === session &&
						info.present &&
						info.kind === SessionWorkspace.name &&
						roles.value.length === 1 &&
						roles.value[0] === owner
						? run(runtime.value.home, session, json, true)
						: refused;
				},
			};
		},
		{
			admit: ({ session }, who) =>
				constant(who.kind === "worker" && who.session === session ? allow({}) : deny("Worker only")),
			untraced: true,
		},
	);
});
