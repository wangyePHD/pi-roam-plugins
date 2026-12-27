import { defineFacet, int, obj, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	command,
	homePath,
	LinkIcon,
	navigate,
	pageHold,
	plugin,
	useCommand,
	useHeld,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { ConnectApp, nameSchema, WindowHere } from "./contract.ts";
import { Dashboard } from "./dashboard.tsx";
import { messages } from "./messages.ts";
import { connect } from "./plugin.ts";

const open = { id: connect.id("open"), title: messages.message("title"), icon: LinkIcon };
const aliasSlot = plugin(connect.name).pageSlot("alias", {
	initial: { alias: "", at: 0 },
	stored: { version: 1, schema: obj({ alias: nameSchema, at: int({ min: 0 }) }) },
});

function Presence() {
	const [{ alias, at }] = usePageSlot(aliasSlot);
	useHeld(WindowHere, { alias, changed: String(at) }, []);
	useCommand(open, () => navigate(homePath([], ConnectApp)));
	return null;
}
function Screen() {
	const [alias, setAlias] = usePageSlot(aliasSlot);
	return <Dashboard alias={alias.alias} setAlias={(name) => setAlias({ alias: name, at: Date.now() })} />;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	appView(self, { id: ConnectApp, title: open.title, icon: LinkIcon, component: Screen });
	command(self, open);
	pageHold(self, Presence);
});
