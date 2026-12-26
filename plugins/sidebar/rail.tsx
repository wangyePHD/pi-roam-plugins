// The sidebar: a full-width Search button that opens this plugin's global search panel, a New button that asks
// whether to start a session or a project, and below them two buttons: Sessions (left, shown first) and Projects
// (right), with a Global button beside them. Sessions is this plugin's flat list of every session, newest activity
// first; Projects keeps the coding app's own body sections (Pinned and Places) with places and sessions only (no
// things at any level: no project Session defaults or inherited things); Global opens Pi's own things (Session
// defaults, Skills, Prompt templates…) as a second-level panel of the rail.
// Only header actions explicitly marked after-new-* appear below New. Other plugin settings stay in Settings.

import { Button, Heading, Menu } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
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
import { SessionsList } from "./sessions-list.tsx";
import { ProjectCounts, useUnreadRail } from "./unread.tsx";

type View = "sessions" | "projects" | "rooms" | "global";
type Browse = Exclude<View, "global">;

/** One rail over the coding app's model. */
export function SidebarRail({ model: native }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const global = useGlobalTitle();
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
		if (!docked || !node || !viewport) return;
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
	}, [docked]);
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
						<Section key={part} model={model} root={root} />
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
						<button
							aria-selected={view === "sessions"}
							className={view === "sessions" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
							data-sidebar-tab="sessions"
							onClick={() => setView("sessions")}
							role="tab"
							type="button"
						>
							{t("sessions")}
						</button>
						<button
							aria-selected={view === "projects"}
							className={view === "projects" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
							data-sidebar-tab="projects"
							onClick={() => setView("projects")}
							role="tab"
							type="button"
						>
							{t("projects")}
						</button>
						<button
							aria-selected={view === "rooms"}
							className={view === "rooms" ? `${styles.tab} ${styles.tabActive}` : styles.tab}
							data-sidebar-tab="rooms"
							onClick={() => setView("rooms")}
							role="tab"
							type="button"
						>
							协作室
						</button>
					</div>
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
			<div className={styles.browse} data-coding-browse="">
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
									<Section model={tree} root={root} />
								</section>
							),
						)}
					</ProjectCounts>
				)}
			</div>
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
