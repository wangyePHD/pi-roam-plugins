import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MonitoringIcon, plugin, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, type SideCommandsProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useState } from "react";
import { paneCursor } from "./pane.ts";
import { Panel } from "./panel.tsx";
import { Dashboard, p } from "./plugin.ts";

const pane = plugin(p.name).sidePart<undefined>("pane");
const messages = p.messages({ en: { title: "科研看板" } });
const NO_READ = [] as const;

// SessionCommands mounts every side entry's commands even before its tab exists.
function Commands(props: SideCommandsProps<undefined>) {
	return <Watch key={props.session} {...props} />;
}
function Watch({ session, open }: SideCommandsProps<undefined>) {
	const [changed] = useState(() => paneCursor(Date.now()));
	const hold = useHeld(Dashboard, { session }, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const show = useEffectEvent(() => open(undefined, { focus: false }));
	useEffect(() => {
		if (!held) return;
		const remote = held.plain;
		let stopped = false;
		let timer: number | undefined;
		async function poll() {
			const result = await overlap((ctx) => remote.run({ json: '{"op":"status"}' }, ctx));
			if (stopped) return;
			if (result.kind === "done" && changed(result.value.json)) show();
			if (!stopped) timer = window.setTimeout(poll, result.kind === "done" ? 1500 : 5000);
		}
		void poll();
		return () => {
			stopped = true;
			window.clearTimeout(timer);
		};
	}, [held, overlap, changed]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: pane,
			title: messages.message("title"),
			icon: MonitoringIcon,
			placement: "beside",
			opens: "menu",
			tabs: "one",
			component: Panel,
			commands: Commands,
		}),
	]);
});
