import { NO_TIME, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationSetting, SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ChevronRightIcon,
	CompressIcon,
	RefreshIcon,
	SettingsEthernetIcon,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import styles from "./canvas.module.css";
import { Connectors } from "./connectors.tsx";
import { ChildSheet } from "./details.tsx";
import { DigestWorkers, digestSpec, useNodeDigests } from "./digests.tsx";
import { Inspector } from "./inspector.tsx";
import { compareConversation, layoutAgents } from "./layout.ts";
import { messages } from "./messages.ts";
import { AgentNode, type AgentNodeData } from "./nodes.tsx";
import { type CanvasView, InspectorSlot, SelectionSlot, ViewSlot } from "./plugin.ts";

const READ = ["subagents", "archivedSubagents", "settings", "model", "main", "conversations", "location"] as const;
const EMPTY_ROWS: readonly SubagentRow[] = [];
const MIN_SCALE = 0.2;
const MAX_SCALE = 3;
const ZOOM_STEP = 1.2;
const NARROW_WIDTH = 460;
const FIT_MARGIN = 24;

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function sameView(a: CanvasView | null, b: CanvasView | null): boolean {
	return a !== null && b !== null && a.x === b.x && a.y === b.y && a.scale === b.scale;
}

function cleanView(value: CanvasView | null): CanvasView | null {
	if (
		value === null ||
		!Number.isFinite(value.x) ||
		!Number.isFinite(value.y) ||
		!Number.isFinite(value.scale) ||
		value.scale <= 0
	) {
		return null;
	}
	return { x: value.x, y: value.y, scale: clamp(value.scale, MIN_SCALE, MAX_SCALE) };
}

function settingModel(setting: ConversationSetting | undefined): ModelChoice | null | undefined {
	return setting?.model;
}

function settingLocation(setting: ConversationSetting | undefined): Location | null | undefined {
	return setting?.location;
}

function modelWords(
	choice: ModelChoice | null | undefined,
	offered: readonly ProviderRow[] | undefined,
): string | undefined {
	if (choice === null || choice === undefined) return undefined;
	const provider = offered?.find((row) => row.provider === choice.provider);
	const info = provider?.models.find((model) => model.model === choice.model);
	return info?.name ?? choice.model;
}

type ProviderRow = {
	readonly provider: string;
	readonly name: string;
	readonly providerName: string;
	readonly models: readonly { readonly model: string; readonly name: string }[];
};

function providerWords(
	choice: ModelChoice | null | undefined,
	offered: readonly ProviderRow[] | undefined,
): string | undefined {
	if (choice === null || choice === undefined) return undefined;
	const row = offered?.find((each) => each.provider === choice.provider);
	return row?.name || row?.providerName || choice.provider;
}

function samePlace(a: Location | null | undefined, b: Location | null | undefined): boolean {
	return (
		a !== null && a !== undefined && b !== null && b !== undefined && a.machine === b.machine && a.folder === b.folder
	);
}

function locationText(location: Location | null | undefined, machineName: (id: string) => string): string | undefined {
	if (location === null || location === undefined) return undefined;
	return `${machineName(location.machine)} · ${location.folder}`;
}

function locationDiff(
	location: Location | null | undefined,
	mainLocation: Location | null | undefined,
	machineName: (id: string) => string,
): string | undefined {
	if (location === null || location === undefined) return undefined;
	if (samePlace(location, mainLocation)) return undefined;
	const machine = machineName(location.machine);
	if (mainLocation === null || mainLocation === undefined || location.machine !== mainLocation.machine) {
		return `${machine} · ${location.folder}`;
	}
	return location.folder;
}

/** The side pane's component: one independent read-only canvas for the session it is opened in. */
export function AgentCanvasPane({ session }: SidePartProps<undefined>) {
	return <AgentCanvas key={session} session={session} />;
}

export function AgentCanvas({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const phone = useNarrowViewport();
	const hold = useSessionAgent(session, READ);
	const mainHold = useMainConversation(session);
	const offered = useSessionModels(session, "own");
	const machines = useMachines(session);
	const shown = usePaneShown();
	const openConversation = useOpenConversation();
	const [storedView, setStoredView] = usePageSlot(ViewSlot, session);
	const [selected, setSelected] = usePageSlot(SelectionSlot, session);
	const [detailOpen, setDetailOpen] = usePageSlot(InspectorSlot, session);
	const [sheetChild, setSheetChild] = useState<SubagentRow | null>(null);
	const [view, setView] = useState<CanvasView | null>(() => cleanView(storedView));
	const [archivedOpen, setArchivedOpen] = useState(false);
	const [hovered, setHovered] = useState<string | null>(null);
	const [rootWidth, setRootWidth] = useState(0);
	const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
	const rootRef = useRef<HTMLElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number } | null>(null);
	const [panning, setPanning] = useState(false);

	const data = hold.kind === "ready" ? hold.held.data : undefined;
	const mainKey = data?.main ?? (mainHold.kind === "ready" ? mainHold.main : undefined);
	const activeRows = data?.subagents.rows ?? EMPTY_ROWS;
	const archivedRows = data?.archivedSubagents.rows ?? EMPTY_ROWS;
	const offeredRows = offered.kind === "ready" ? offered.rows : undefined;
	const machineRows = machines.kind === "ready" ? machines.rows : undefined;

	const machineName = useCallback(
		(id: string) => machineRows?.find((row) => row.machine === id)?.name ?? id,
		[machineRows],
	);

	const nodes = useMemo((): readonly AgentNodeData[] => {
		if (data === undefined) return [];
		const settings = data.settings.rows;
		const defaultModel = data.model;
		const defaultLocation = data.location;
		const mainSetting = mainKey === undefined ? undefined : settings.find((row) => row.conversation === mainKey);
		const mainRow =
			mainKey === undefined ? undefined : data.conversations.rows.find((row) => row.conversation === mainKey);
		const mainModel =
			settingModel(mainSetting) !== undefined ? settingModel(mainSetting) : (mainRow?.model ?? defaultModel);
		const mainOwnLocation = settingLocation(mainSetting);
		const mainLocation = mainOwnLocation === undefined ? defaultLocation : mainOwnLocation;
		const mainNode: AgentNodeData = {
			id: "main",
			kind: "main",
			name: t("main"),
			model: mainModel ?? null,
			modelWords: modelWords(mainModel, offeredRows),
			modelId: mainModel?.model,
			providerId: mainModel?.provider,
			provider: providerWords(mainModel, offeredRows),
			thinking: mainModel?.thinking,
			run: mainRow?.run,
			lastActivityAt: mainRow?.lastActivityAt ?? NO_TIME,
			forked: false,
			location: locationText(mainLocation, machineName),
			machine: mainLocation === null || mainLocation === undefined ? undefined : machineName(mainLocation.machine),
			folder: mainLocation?.folder,
		};
		const subs = activeRows.toSorted((a, b) => compareConversation(a.conversation, b.conversation));
		const subNodes: AgentNodeData[] = subs.map((row) => {
			const setting = settings.find((item) => item.conversation === row.conversation);
			const own = settingLocation(setting);
			const effective =
				row.conversation === mainKey ? mainLocation : own !== undefined ? own : (row.location ?? mainLocation);
			return {
				id: row.conversation,
				kind: "subagent",
				name: row.name,
				model: row.model,
				modelWords: modelWords(row.model, offeredRows),
				modelId: row.model?.model,
				providerId: row.model?.provider,
				provider: providerWords(row.model, offeredRows),
				thinking: row.model?.thinking,
				run: row.run,
				lastActivityAt: row.lastActivityAt,
				forked: row.forked,
				location: locationText(effective, machineName),
				machine: effective === null || effective === undefined ? undefined : machineName(effective.machine),
				folder: effective?.folder,
				locationDiff: locationDiff(effective, mainLocation, machineName),
			};
		});
		return [mainNode, ...subNodes];
	}, [activeRows, data, machineName, mainKey, offeredRows, t]);

	const activeNodes = useMemo(() => nodes.filter((node) => node.kind === "subagent"), [nodes]);
	const counts = useMemo(() => {
		let working = 0;
		let done = 0;
		let failed = 0;
		let stopped = 0;
		for (const node of activeNodes) {
			const kind = node.run?.kind;
			if (kind === "busy") working++;
			else if (kind === "failed") failed++;
			else if (kind === "stopped") stopped++;
			else if (kind === "idle" && node.lastActivityAt > 0) done++;
		}
		return { working, done, failed, stopped };
	}, [activeNodes]);
	const subKey = activeNodes.map((node) => node.id).join("|");
	const layout = useMemo(() => layoutAgents(subKey === "" ? [] : subKey.split("|")), [subKey]);
	const runningKey = nodes
		.filter((node) => node.run?.kind === "busy")
		.map((node) => node.id)
		.join("|");
	const running = useMemo(() => new Set(runningKey === "" ? [] : runningKey.split("|")), [runningKey]);
	const anyBusy = runningKey !== "";

	const rawById = useMemo(() => {
		const map = new Map<string, SubagentRow>();
		for (const row of activeRows) map.set(row.conversation, row);
		for (const row of archivedRows) map.set(row.conversation, row);
		return map;
	}, [activeRows, archivedRows]);

	// Bounded digests for active nodes: first task, latest visible reply and tool, read once per node phase, queued two
	// at a time while the canvas shows. The inspector reuses these summaries instead of reading again.
	const digestSpecs = useMemo(
		() =>
			nodes
				.map((node) => {
					const conversation = node.id === "main" ? mainKey : (node.id as ConversationKey);
					if (conversation === undefined) return "";
					return digestSpec(node.id, conversation, node.run?.kind === "busy");
				})
				.filter((part) => part !== "")
				.join("\u001e"),
		[nodes, mainKey],
	);
	const { digests, workers: digestWorkers, onDone: onDigestDone } = useNodeDigests(digestSpecs, shown);

	// One clock for the canvas, only while shown and something runs; idle nodes receive `now` as 0 and memo skips them.
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!shown || !anyBusy) return;
		setNow(Date.now());
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [anyBusy, shown]);

	// Persist the view after a short quiet period, and once more when the pane unmounts (switch tab, close pane).
	const latestView = useRef(view);
	latestView.current = view;
	useEffect(() => {
		if (view === null || sameView(storedView, view)) return;
		const timer = window.setTimeout(() => setStoredView(view), 160);
		return () => window.clearTimeout(timer);
	}, [setStoredView, storedView, view]);
	useEffect(
		() => () => {
			const final = latestView.current;
			if (final !== null) setStoredView(final);
		},
		[setStoredView],
	);

	useLayoutEffect(() => {
		const el = rootRef.current;
		if (el === null) return;
		const measure = () => setRootWidth(el.getBoundingClientRect().width || el.clientWidth);
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	const ready = hold.kind === "ready";
	const stacked = phone || (rootWidth > 0 && rootWidth < NARROW_WIDTH);

	useLayoutEffect(() => {
		const el = viewportRef.current;
		if (el === null || !ready || stacked) return;
		const measure = () => {
			const rect = el.getBoundingClientRect();
			const width = rect.width || el.clientWidth;
			const height = rect.height || el.clientHeight;
			setViewportSize((old) => (old.width === width && old.height === height ? old : { width, height }));
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [ready, stacked]);

	const fitView = useCallback(() => {
		if (stacked || viewportSize.width <= 0 || viewportSize.height <= 0) return;
		const usableW = Math.max(1, viewportSize.width - FIT_MARGIN * 2);
		const usableH = Math.max(1, viewportSize.height - FIT_MARGIN * 2);
		const scale = clamp(Math.min(usableW / layout.width, usableH / layout.height, 1), MIN_SCALE, 1);
		setView({
			x: (viewportSize.width - layout.width * scale) / 2,
			y: (viewportSize.height - layout.height * scale) / 2,
			scale,
		});
	}, [layout.height, layout.width, stacked, viewportSize.height, viewportSize.width]);

	const resetView = useCallback(() => {
		if (stacked || viewportSize.width <= 0 || viewportSize.height <= 0) return;
		setView({
			x: (viewportSize.width - layout.width) / 2,
			y: (viewportSize.height - layout.height) / 2,
			scale: 1,
		});
	}, [layout.height, layout.width, stacked, viewportSize.height, viewportSize.width]);

	const zoomAt = useCallback(
		(factor: number, cx?: number, cy?: number) => {
			if (stacked) return;
			setView((current) => {
				if (current === null) return current;
				const next = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
				if (next === current.scale) return current;
				const px = cx ?? viewportSize.width / 2;
				const py = cy ?? viewportSize.height / 2;
				const ratio = next / current.scale;
				return {
					scale: next,
					x: px - (px - current.x) * ratio,
					y: py - (py - current.y) * ratio,
				};
			});
		},
		[stacked, viewportSize.height, viewportSize.width],
	);

	// First view: the saved one if there is one, else fit once the viewport and layout are known.
	useEffect(() => {
		if (!ready || stacked || view !== null || viewportSize.width <= 0 || viewportSize.height <= 0) return;
		fitView();
	}, [fitView, ready, stacked, view, viewportSize.height, viewportSize.width]);

	// Wheel zoom is deliberately non-passive here: inside the canvas it never scrolls the page; the stacked list keeps
	// its normal scrolling.
	useEffect(() => {
		const el = viewportRef.current;
		if (el === null || !ready) return;
		const onWheel = (event: WheelEvent) => {
			if (stacked || event.deltaY === 0) return;
			event.preventDefault();
			const rect = el.getBoundingClientRect();
			const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
			const intensity = event.ctrlKey ? 0.012 : 0.0016;
			zoomAt(Math.exp(-event.deltaY * unit * intensity), event.clientX - rect.left, event.clientY - rect.top);
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [ready, stacked, zoomAt]);

	const openRow = useCallback(
		(row: SubagentRow) => {
			if (openConversation !== undefined) openConversation(row.conversation);
			else setSheetChild(row);
		},
		[openConversation],
	);

	const openNodeConversation = useCallback(
		(node: AgentNodeData) => {
			if (node.kind !== "subagent" || node.id === "main") return;
			const row = rawById.get(node.id);
			if (row !== undefined) openRow(row);
		},
		[openRow, rawById],
	);

	// A click selects the node and opens its details; the inspector's button or a double-click opens the conversation.
	const activate = useCallback(
		(node: AgentNodeData) => {
			setSelected(node.id);
			setDetailOpen(true);
		},
		[setDetailOpen, setSelected],
	);

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (stacked || event.button !== 0 || view === null) return;
		if ((event.target as Element).closest("button, [data-agent-node]") !== null) return;
		event.currentTarget.setPointerCapture(event.pointerId);
		drag.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, ox: view.x, oy: view.y };
		setPanning(true);
	};
	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (current === null || current.id !== event.pointerId) return;
		setView((old) =>
			old === null
				? old
				: { ...old, x: current.ox + event.clientX - current.sx, y: current.oy + event.clientY - current.sy },
		);
	};
	const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
		const current = drag.current;
		if (current === null || current.id !== event.pointerId) return;
		drag.current = null;
		setPanning(false);
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
	};

	const countsList: { key: "working" | "done" | "failed" | "stopped"; label: string; value: number }[] = [
		{ key: "working", label: t("working"), value: counts.working },
		{ key: "done", label: t("done"), value: counts.done },
		{ key: "failed", label: t("failedCount"), value: counts.failed },
		{ key: "stopped", label: t("stoppedCount"), value: counts.stopped },
	];

	const selectedNode = selected === null ? undefined : nodes.find((node) => node.id === selected);
	const showInspector = detailOpen && selectedNode !== undefined;
	const wideInspector = rootWidth >= 760;
	const closeInspector = useCallback(() => {
		setDetailOpen(false);
		const id = selected;
		if (id === null) return;
		window.setTimeout(() => {
			rootRef.current?.querySelector<HTMLElement>(`[data-agent-node="${id}"]`)?.focus();
		}, 0);
	}, [selected, setDetailOpen]);
	// Escape closes the inspector first; a menu or dialog that took it keeps it (its defaultPrevented).
	useEffect(() => {
		if (!showInspector) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			const target = event.target;
			if (
				target instanceof Element &&
				target.closest('[role="dialog"], [role="menu"], [data-popup-open]') !== null
			) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			closeInspector();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [closeInspector, showInspector]);
	const hint =
		selectedNode === undefined
			? t("hint")
			: selectedNode.kind === "main"
				? t("hintMain")
				: t("hintSub", selectedNode.name);

	if (hold.kind !== "ready") {
		const failed = hold.kind === "failed";
		return (
			<section className={styles.root} data-agent-canvas={session} data-agent-canvas-state={hold.kind} ref={rootRef}>
				<header className={styles.header}>
					<span className={styles.title}>
						<SettingsEthernetIcon />
						<span>{t("title")}</span>
					</span>
				</header>
				{hold.kind === "loading" ? (
					<output aria-busy="true" className={styles.loading} data-agent-loading="">
						<span className={styles.loadingText}>{t("loading")}</span>
						<span className={`${styles.skeleton} ${styles.skeletonMain}`} />
						<span className={`${styles.skeleton} ${styles.skeletonSub}`} />
						<span className={`${styles.skeleton} ${styles.skeletonSub} ${styles.skeletonSubSecond}`} />
					</output>
				) : (
					<div className={styles.state} data-agent-error={hold.kind} role={failed ? "alert" : "status"}>
						<WarningIcon aria-hidden="true" />
						<p className={styles.stateText}>{failed ? t("failed") : t("unavailable")}</p>
						{failed ? (
							<p className={styles.stateDetail}>{hold.error}</p>
						) : hold.why ? (
							<p className={styles.stateDetail}>{hold.why}</p>
						) : null}
					</div>
				)}
			</section>
		);
	}

	const canvasReady = stacked || view !== null;
	const worldStyle =
		view === null
			? undefined
			: {
					width: layout.width,
					height: layout.height,
					transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
				};

	return (
		<section
			className={styles.root}
			data-agent-canvas={session}
			data-agent-canvas-state="ready"
			data-agent-stacked={stacked || undefined}
			ref={rootRef}
		>
			<header className={styles.header}>
				<span className={styles.title}>
					<SettingsEthernetIcon />
					<span>{t("title")}</span>
				</span>
				{activeNodes.length > 0 ? (
					<span className={styles.counts}>
						{countsList
							.filter((item) => item.value > 0)
							.map((item) => (
								<span
									className={styles.count}
									data-agent-count={item.key}
									data-count={item.value}
									key={item.key}
								>
									<span>{item.value}</span> {item.label}
								</span>
							))}
					</span>
				) : null}
			</header>

			<div className={styles.stage} data-agent-dock={wideInspector ? "side" : "bottom"} data-agent-stage="">
				{stacked ? (
					<div className={styles.stack} data-agent-stack="" ref={viewportRef}>
						<div className={styles.stackInner}>
							{nodes.map((node) => (
								<AgentNode
									digest={digests.get(node.id)}
									hovered={hovered === node.id}
									key={node.id}
									node={node}
									now={node.run?.kind === "busy" ? now : 0}
									onActivate={activate}
									onHover={setHovered}
									onOpenConversation={openNodeConversation}
									selected={selected === node.id}
									stacked
									x={0}
									y={0}
								/>
							))}
							{activeNodes.length === 0 ? (
								<output className={styles.emptyNote} data-agent-empty="">
									{t("empty")}
								</output>
							) : null}
						</div>
					</div>
				) : (
					<div
						aria-label={t("title")}
						className={panning ? `${styles.viewport} ${styles.panning}` : styles.viewport}
						data-agent-canvas-viewport=""
						data-panning={panning || undefined}
						onPointerCancel={endDrag}
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerUp={endDrag}
						ref={viewportRef}
						role="application"
					>
						{canvasReady ? (
							<div className={styles.world} data-agent-canvas-world="" style={worldStyle}>
								<Connectors hovered={hovered} layout={layout} running={running} selected={selected} />
								{nodes.map((node) => {
									const box = layout.byId.get(node.id);
									if (box === undefined) return null;
									return (
										<AgentNode
											digest={digests.get(node.id)}
											hovered={hovered === node.id}
											key={node.id}
											node={node}
											now={node.run?.kind === "busy" ? now : 0}
											onActivate={activate}
											onHover={setHovered}
											onOpenConversation={openNodeConversation}
											selected={selected === node.id}
											stacked={false}
											x={box.x}
											y={box.y}
										/>
									);
								})}
							</div>
						) : null}
						{activeNodes.length === 0 ? (
							<output className={styles.emptyNote} data-agent-empty="">
								{t("empty")}
							</output>
						) : null}
					</div>
				)}
				{showInspector && selectedNode !== undefined ? (
					<Inspector
						digest={digests.get(selectedNode.id)}
						key={selectedNode.id}
						node={selectedNode}
						now={selectedNode.run?.kind === "busy" ? now : 0}
						onClose={closeInspector}
						onOpenConversation={openNodeConversation}
						session={session}
					/>
				) : null}
			</div>
			{archivedRows.length > 0 ? (
				<div className={styles.archived} data-agent-archived="">
					<button
						aria-expanded={archivedOpen}
						aria-label={archivedOpen ? t("archivedOpen") : t("archivedClosed")}
						className={styles.archivedToggle}
						data-agent-archived-toggle=""
						onClick={() => setArchivedOpen((open) => !open)}
						type="button"
					>
						<ChevronRightIcon aria-hidden="true" className={archivedOpen ? styles.chevronOpen : styles.chevron} />
						<span>{t("archived", archivedRows.length)}</span>
					</button>
					{archivedOpen ? (
						<div className={styles.archivedList} data-agent-archived-list="">
							{archivedRows
								.toSorted((a, b) => compareConversation(a.conversation, b.conversation))
								.map((row) => (
									<button
										className={styles.archivedRow}
										data-agent-archived-row={row.conversation}
										key={row.conversation}
										onClick={() => openRow(row)}
										title={t("openSubagent", row.name)}
										type="button"
									>
										<span className={styles.archivedName}>{row.name}</span>
										{modelWords(row.model, offeredRows) !== undefined ? (
											<span className={styles.archivedModel}>{modelWords(row.model, offeredRows)}</span>
										) : null}
									</button>
								))}
						</div>
					) : null}
				</div>
			) : null}

			<footer className={styles.footer}>
				<span className={styles.hint} title={hint}>
					{hint}
				</span>
				<div className={styles.toolbar} data-agent-toolbar="">
					{stacked ? null : (
						<>
							<button
								aria-label={t("zoomOut")}
								className={styles.toolButton}
								data-agent-zoom-out=""
								onClick={() => zoomAt(1 / ZOOM_STEP)}
								title={t("zoomOut")}
								type="button"
							>
								<span aria-hidden="true">−</span>
							</button>
							<button
								aria-label={t("reset")}
								className={styles.zoomLabel}
								data-agent-zoom-label=""
								onClick={resetView}
								title={t("reset")}
								type="button"
							>
								{t("zoomLabel", (view?.scale ?? 1) * 100)}
							</button>
							<button
								aria-label={t("zoomIn")}
								className={styles.toolButton}
								data-agent-zoom-in=""
								onClick={() => zoomAt(ZOOM_STEP)}
								title={t("zoomIn")}
								type="button"
							>
								<AddIcon />
							</button>
							<span aria-hidden="true" className={styles.divider} />
							<button
								aria-label={t("fit")}
								className={styles.toolButton}
								data-agent-fit=""
								onClick={fitView}
								title={t("fit")}
								type="button"
							>
								<CompressIcon />
							</button>
							<button
								aria-label={t("autoLayout")}
								className={styles.toolButton}
								data-agent-auto-layout=""
								onClick={fitView}
								title={t("autoLayout")}
								type="button"
							>
								<RefreshIcon />
							</button>
						</>
					)}
				</div>
			</footer>

			<DigestWorkers onDone={onDigestDone} requests={digestWorkers} session={session} />
			{sheetChild !== null ? (
				<ChildSheet child={sheetChild} close={() => setSheetChild(null)} session={session} />
			) : null}
		</section>
	);
}
