import {
	defineFacet,
	PI_WORKSPACE,
	reportError,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { SessionView } from "@earendil-works/pi-roam/v1/transcript";
import {
	createPortal,
	pageHold,
	useLocate,
	useMe,
	usePageView,
	useRegistry,
	useRolePlaces,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type PageShown, useDrawnPage } from "@earendil-works/pi-roam/v1/web/kit";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, StepsPane, type StepsSpot } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	Component,
	memo,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { listen } from "./intent.ts";
import { fastSessions } from "./plugin.ts";
import { prune, touch, type Visit } from "./policy.ts";
import { type Chat, railScroll, ScrollMarks } from "./scroll.ts";

class Guard extends Component<{ children: ReactNode }> {
	override state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	override componentDidCatch(error: unknown) {
		reportError(`${fastSessions.name}: warming disabled`, error);
	}
	override render() {
		return this.state.failed ? null : this.props.children;
	}
}
const ignore = () => {};
// The registered Steps component shares the foreground's private ConversationModels.
// Never create an editor, session frame, transcript list, or visible Steps selection.
const Hold = memo(function Hold({ session }: { session: SessionId }) {
	const place = useLocate({ kind: "workspace", workspace: session });
	const main = useMainConversation(session);
	const part = useRegistry(SessionParts)?.find((p) => p.slot === "side" && p.part === StepsPane.part);
	const key = useId();
	if (place.kind !== "ready" || main.kind !== "ready" || part?.slot !== "side" || !part.keepMounted) return null;
	const piece = part.pieceOf({ conversation: main.main, run: `${fastSessions.name}:none:${key}` } satisfies StepsSpot);
	return <part.component session={session} conversation={main.main} piece={piece} onPiece={ignore} />;
});
function current(page: PageShown) {
	if (
		page.kind === "target" &&
		page.face.kind === "view" &&
		page.face.view === SessionView &&
		page.target.kind === "workspace"
	)
		return sessionOf(page.target.workspace);
	if (page.kind !== "app" || page.app.id !== CodingApp || page.focus?.kind !== "workspace") return;
	const leaf = page.path.at(-1);
	if (leaf?.kind !== SessionWorkspace.name) return;
	const route = page.app.route?.parse(page.piece)?.value;
	if (
		route &&
		typeof route === "object" &&
		"kind" in route &&
		["settings", "inbox", "start"].includes(String(route.kind))
	)
		return;
	return sessionOf(leaf.workspace);
}
const all = {};
function Cache() {
	const page = useDrawnPage(usePageView());
	const active = current(page);
	const plain = page.kind === "app" && page.app.id === CodingApp && page.piece.length === 0 ? active : undefined;
	const activity = useWorkspace(plain, ["activity"] as const);
	const chat = useRef<Chat | undefined>(undefined);
	const [marks] = useState(() => new ScrollMarks());
	const scroll = useRef<ReturnType<typeof railScroll>>(undefined);
	useLayoutEffect(() => {
		const instance = railScroll(marks, () => chat.current);
		scroll.current = instance;
		return () => instance?.close();
	}, [marks]);
	useLayoutEffect(() => {
		const facts = activity.kind === "ready" ? activity.held.data.activity : undefined;
		const summary = facts?.summary;
		const conversation = summary?.main ?? ROOT_MAIN;
		chat.current =
			plain &&
			facts?.attention === "none" &&
			summary?.run === "idle" &&
			typeof summary.answeredAt === "number" &&
			typeof conversation === "string"
				? { session: plain, conversation, answered: summary.answeredAt }
				: undefined;
		scroll.current?.attempt();
	}, [plain, activity]);
	const last = useRef(active);
	const [list, set] = useState<Visit[]>([]);
	const [sink] = useState(() => document.createDocumentFragment());
	const places = useRolePlaces(PI_WORKSPACE, all);
	const rows = places.kind === "ready" ? places.rows : undefined;
	const live = useMemo(
		() => new Set(rows?.filter((r) => r.kind === SessionWorkspace.name).map((r) => sessionOf(r.workspace))),
		[rows],
	);
	useEffect(() => {
		const left = last.current;
		last.current = active;
		const time = performance.now();
		set((old) => {
			const valid = prune(old, time, active, live);
			return left && left !== active && live.has(left) ? touch(valid, left, time) : valid;
		});
	}, [active, live]);
	const hint = useEffectEvent((raw: string) => {
		const id = sessionOf(raw as WorkspaceId);
		if (!live.has(id) || id === active) return;
		const time = performance.now();
		set((old) => touch(old, id, time, true));
	});
	useEffect(() => listen((raw) => hint(raw)), []);
	useEffect(() => {
		if (!list.length) return;
		const end = Math.min(...list.map((v) => v.until));
		const clean = () => {
			const time = performance.now();
			set((old) => prune(old, time));
		};
		let timer: ReturnType<typeof setTimeout>;
		function expire() {
			const ms = end - performance.now();
			if (ms <= 0) clean();
			else timer = setTimeout(expire, Math.ceil(ms));
		}
		expire();
		document.addEventListener("visibilitychange", clean);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", clean);
		};
	}, [list]);
	return createPortal(
		<PaneShown value={false}>
			{list.map(({ id }) =>
				live.has(id) && id !== active ? (
					<Guard key={id}>
						<Hold session={id} />
					</Guard>
				) : null,
			)}
		</PaneShown>,
		sink,
	);
}
function Fast() {
	const me = useMe();
	return me?.kind === "person" && me.owner ? (
		<Guard key={me.person}>
			<Cache />
		</Guard>
	) : null;
}
export default defineFacet((_host, self) => pageHold(self, Fast));
