import { allow, constant, defineFacet, deny, PI_WORKSPACE, Workspace } from "@earendil-works/pi-roam/v1";
import { People, RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Gate } from "./plugin.ts";
export default defineFacet((host) => {
	host.serve(
		Gate,
		({ session }, who, _, self) => {
			const roles = self.get(RolePersons, { workspace: PI_WORKSPACE }).persons,
				here = self.get(Workspace, { workspace: session }),
				people = self.get(People, {});
			return {
				run: async (_, ctx) => {
					const owner = (await people.owner({}, ctx)).person;
					const info = here.info.value;
					return {
						json:
							who.kind === "worker" &&
							who.session === session &&
							info.present &&
							info.kind === SessionWorkspace.name &&
							roles.value.length === 1 &&
							roles.value[0] === owner
								? "ok"
								: "denied",
					};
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
