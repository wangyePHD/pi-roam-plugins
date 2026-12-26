// The rail keeps Pi's Projects tree and menus. Its other two views share the same navigation and tools.
// Header actions explicitly marked after-new-* are opt-in. Other plugin settings stay in Settings.

import { Button, Heading, Menu } from "@earendil-works/elanor-react";
import { bool, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChatBubbleIcon,
	ChevronLeftIcon,
	FolderIcon,
	SearchIcon,
	SettingsIcon,
	useLinks,
	useMessages,
	useMessageText,
	usePageSlot,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComponentType, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProjectGlyph, useProjectRail } from "./appearance.tsx";
import { GlobalPanel, useGlobalTitle, withoutThings } from "./global-things.tsx";
import { messages } from "./messages.ts";
import { HoverPreview } from "./preview.tsx";
import { NewProjectDialog } from "./project-dialog.tsx";
import { QuickSend } from "./quick-send.tsx";
import styles from "./rail.module.css";
import { RoomsPanel } from "./rooms-panel.tsx";
import { SearchPanel } from "./search-panel.tsx";
import { SectionAction, SectionHead, ToolSlot } from "./section-head.tsx";
import { SessionsList } from "./sessions-list.tsx";
import { ProjectCounts, useUnreadRail } from "./unread.tsx";

type View = "sessions" | "projects" | "rooms" | "global";
type Browse = Exclude<View, "global">;
const views = ["sessions", "projects", "rooms"] as const;

/** One rail over the coding app's model. */
export function SidebarRail({ model: native }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const global = useGlobalTitle();
	const [tools, setTools] = useState<HTMLDivElement | null>(null);
	const [view, setView] = useState<View>("sessions");
	// Where Back returns to: the view the Global panel was opened from.
	const [browse, setBrowse] = useState<Browse>("sessions");
	const model = useProjectRail(useUnreadRail(native, view === "projects"));
	const tree = withoutThings(model);
	const rail = useRef<HTMLElement>(null);
	// The Global panel takes the keyboard when it opens (its Back button), and gives it back to its own button on
	// closing: the button that opened it is gone from the page while the panel shows, and Escape works in the rail only.
	const back = useRef<HTMLButtonElement>(null);
	const toggle = useRef<HTMLButtonElement>(null);
	const shown = useRef<View>(view);
	useEffect(() => {
		if (view === "global") back.current?.focus({ preventScroll: true });
		else if (shown.current === "global") toggle.current?.focus({ preventScroll: true });
		shown.current = view;
	}, [view]);
	const docked = model.sections.some((s) => s.slot === "body" && bottom(s.part));
	// Elanor wraps the rail in a content-sized element, so 100% alone does not reach the footer. The rail takes the
	// viewport's height exactly, the list inside it scrolls, and the bottom panel sits below the list, never over it.
	useLayoutEffect(() => {
		const node = rail.current;
		const viewport = node?.closest<HTMLElement>("[data-coding-rail-scroll]");
		if (!node || !viewport) return;
		const place = (height: number) => {
			node.style.blockSize = `${height}px`;
			node.style.minBlockSize = `${height}px`;
		};
		const observer = new ResizeObserver(([entry]) => {
			if (entry) place(entry.contentRect.height);
		});
		observer.observe(viewport);
		return () => {
			observer.disconnect();
			node.style.removeProperty("block-size");
			node.style.removeProperty("min-block-size");
		};
	}, []);
	const { root, sections } = model;
	// Limits portals into the rail foot, not the Projects list. Keep its single subscription mounted across tabs.
	const Limits = sections.find(({ part, slot }) => slot === "body" && part === "local.limits.rings")?.component;
	const links = useLinks();
	const [searching, setSearching] = useState(false);
	const [making, setMaking] = useState(false);
	// The coding app's start screen: `~new/<place>` makes nothing until the first message is sent.
	const startSession = useCallback(() => {
		links.open({ kind: "workspace", workspace: root }, { kind: "piece", piece: ["~new", root] });
	}, [links, root]);
	const onMade = useCallback(
		(made: WorkspaceId) => {
			setMaking(false);
			links.open({ kind: "workspace", workspace: made });
		},
		[links],
	);
	const openGlobal = () => {
		if (view !== "global") setBrowse(view);
		setView("global");
	};
	const closeGlobal = () => setView(browse);
	return (
		<nav
			ref={rail}
			aria-label={t("rail")}
			className={styles.rail}
			data-coding-rail={root}
			onKeyDown={(event) => {
				// A menu or dialog that took Escape keeps it (it marks the key as handled).
				if (event.key !== "Escape" || view !== "global" || event.defaultPrevented) return;
				closeGlobal();
			}}
		>
			{Limits && <Limits model={tree} root={root} />}
			<div className={styles.actions} data-coding-rail-actions="">
				<Button
					className={styles.action}
					data-sidebar-search=""
					title={t("searchLabel")}
					hierarchy="tertiary"
					iconStart={<SearchIcon />}
					aria-label={t("searchLabel")}
					onClick={() => setSearching(true)}
				>
					<span className={styles.label}>{t("search")}</span>
				</Button>
				<Menu.Root>
					<Menu.Trigger
						render={
							<Button
								className={styles.action}
								data-coding-new=""
								title={t("new")}
								hierarchy="tertiary"
								iconStart={<AddIcon />}
								aria-label={t("new")}
							/>
						}
					>
						<span className={styles.label} data-coding-new-label="">
							{t("new")}
						</span>
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="start" sideOffset={4}>
							<Menu.Popup className={styles.menu}>
								<Menu.Item icon={<ChatBubbleIcon />} onClick={startSession}>
									{t("newSession")}
								</Menu.Item>
								<Menu.Item icon={<FolderIcon />} onClick={() => setMaking(true)}>
									{t("newProject")}
								</Menu.Item>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
				{sections.map(({ slot, part, component: Section }) =>
					slot === "header" && /\.after-new-[^.]+$/.test(part) ? (
						<div key={part} className={styles.extra} data-sidebar-utility={part}>
							<Section model={model} root={root} />
						</div>
					) : null,
				)}
			</div>
			{view === "global" ? (
				<div className={styles.panelHead} data-sidebar-global-head="">
					<button
						aria-label={t("back")}
						className={styles.panelBack}
						data-sidebar-global-back=""
						onClick={closeGlobal}
						ref={back}
						title={t("back")}
						type="button"
					>
						<ChevronLeftIcon />
					</button>
					<span className={styles.panelTitle}>{global}</span>
				</div>
			) : (
				<div className={styles.top}>
					<div aria-label={t("rail")} className={styles.tabs} role="tablist">
						{views.map((name, i) => (
							<button
								key={name}
								aria-selected={view === name}
								title={t(name)}
								className={styles.tab}
								role="tab"
								type="button"
								data-sidebar-tab={name}
								tabIndex={view === name ? 0 : -1}
								onClick={() => setView(name)}
								onKeyDown={(event) => {
									const key = event.key;
									const next = new Map([
										["Home", 0],
										["End", views.length - 1],
										["ArrowLeft", (i + views.length - 1) % views.length],
										["ArrowRight", (i + 1) % views.length],
									]).get(key);
									if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
									event.preventDefault();
									event.currentTarget.parentElement
										?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
										[next]?.focus();
									setView(views[next]!);
								}}
							>
								<span>{t(name)}</span>
							</button>
						))}
					</div>
					<div ref={setTools} className={styles.tools} />
					<button
						aria-label={global}
						className={styles.globalButton}
						data-sidebar-global-toggle=""
						onClick={openGlobal}
						ref={toggle}
						title={global}
						type="button"
					>
						<SettingsIcon />
					</button>
				</div>
			)}
			<ToolSlot.Provider value={tools}>
				<div className={styles.browse} data-coding-browse="" key={view}>
					{view === "global" ? (
						<GlobalPanel model={model} />
					) : view === "sessions" ? (
						<SessionsList model={model} root={root} />
					) : view === "rooms" ? (
						<RoomsPanel model={model} />
					) : (
						<ProjectCounts root={root}>
							{sections.map(({ part, slot, title, component: Section }) =>
								slot !== "body" || bottom(part) || part === "local.limits.rings" ? null : (
									<section className={styles.section} data-coding-section={part} key={part}>
										{title === undefined ? null : (
											<Heading className={styles.sectionTitle} level={3} size={6}>
												{text(title)}
											</Heading>
										)}
										{part === "pi.coding.pinned-section" && <PinnedHead root={root} />}
										{part === "pi.coding.places" && <ProjectHead model={tree} />}
										<Section model={tree} root={root} />
									</section>
								),
							)}
						</ProjectCounts>
					)}
				</div>
			</ToolSlot.Provider>
			{docked && <Bottom model={model} />}
			<QuickSend rail={rail} root={root} />
			{view !== "global" && view !== "rooms" && !making && !searching && (
				<HoverPreview key={view} rail={rail} root={root} />
			)}
			{making ? <NewProjectDialog onClose={() => setMaking(false)} onMade={onMade} workspace={root} /> : null}
			{searching ? <SearchPanel workspace={root} onClose={() => setSearching(false)} /> : null}
		</nav>
	);
}

// Keep the native section mounted even when folded. Pi uses its pin list to suppress duplicates in Places.
const foldedPins = webPlugin("tswy.sidebar").pageSlot<boolean>("folded-project-pins", {
	initial: false,
	stored: { version: 1, schema: bool() },
});
function PinnedHead({ root }: { root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const [closed, fold] = usePageSlot(foldedPins, root);
	return <SectionHead kind="pinned" label={t("pinned")} open={!closed} toggle={() => fold(!closed)} />;
}

// Use only the root level already held by Places. No nested tree scan, extra child subscriptions, or
// simulated clicks. Folding top-level projects leaves the person's inner disclosures untouched.
function ProjectHead({ model }: { model: RailModel }) {
	const { t } = useMessages(messages);
	const answer = model.source.useLevel(model.root, model.rootPath);
	const opened = useRef(new Set<WorkspaceId>()).current;
	const [any, setAny] = useState(false);
	const register = useCallback(
		(workspace: WorkspaceId) => {
			opened.add(workspace);
			setAny(true);
			return () => {
				opened.delete(workspace);
				setAny(opened.size > 0);
			};
		},
		[opened],
	);
	if (answer.kind !== "ready" || !answer.value.children) return null;
	const { places, sessions } = model.level(answer.value);
	const folders = places.filter((row) => model.folds(row));
	if (!places.length && !sessions.length) return null;
	return (
		<SectionHead
			kind="projects"
			label={t(sessions.length ? "places" : "projects")}
			count={sessions.length ? undefined : places.length}
		>
			{folders.map((row) => (
				<TrackOpen key={row.workspace} workspace={row.workspace} model={model} register={register} />
			))}
			{folders.length > 0 && (
				<SectionAction
					icon="collapse"
					disabled={!any}
					label={t("collapse")}
					title={t("collapseProjects")}
					onClick={() => {
						for (const workspace of [...opened]) model.toggle(workspace, false);
					}}
				/>
			)}
		</SectionHead>
	);
}

// Explicitly folding a closed project would suppress Pi's automatic reveal next time its path opens.
function TrackOpen({
	model,
	workspace,
	register,
}: {
	model: RailModel;
	workspace: WorkspaceId;
	register: (id: WorkspaceId) => () => void;
}) {
	const open = model.state.useOpening(workspace) !== "folded";
	useLayoutEffect(() => (open ? register(workspace) : undefined), [open, register, workspace]);
	return null;
}

// Opt in with a body part named <plugin>.bottom-<name>. Other rails can render it as an ordinary section.
const bottom = (part: string) => /\.bottom-[^.]+$/.test(part);
function Bottom({ model }: { model: RailModel }) {
	const text = useMessageText();
	return (
		<div className={styles.bottom} data-sidebar-bottom="">
			{model.sections.map((section) => {
				if (section.slot !== "body" || !bottom(section.part)) return null;
				const Section: ComponentType<{
					root: WorkspaceId;
					model: RailModel;
					ProjectGlyph?: typeof ProjectGlyph;
				}> = section.component;
				return (
					<section className={styles.section} data-coding-section={section.part} key={section.part}>
						{section.title !== undefined && (
							<Heading className={styles.sectionTitle} level={3} size={6}>
								{text(section.title)}
							</Heading>
						)}
						<Section root={model.root} model={model} ProjectGlyph={ProjectGlyph} />
					</section>
				);
			})}
		</div>
	);
}
