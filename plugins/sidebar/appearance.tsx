import { Button } from "@earendil-works/elanor-react";
import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AppsIcon,
	BoltIcon,
	BuildIcon,
	CheckIcon,
	CloudIcon,
	CodeIcon,
	DrawIcon,
	ErrorLine,
	FolderIcon,
	HomeIcon,
	LayersIcon,
	MenuBookIcon,
	PublicIcon,
	SheetFrame,
	SmartToyIcon,
	TerminalIcon,
	useAction,
	useHeld,
	useMessages,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import type { RailAction, RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./appearance.module.css";
import { messages } from "./messages.ts";
import { appearance, projects, sidebarPlugin } from "./plugin.ts";
import { badge } from "./triage.ts";

const colors = [
	"#4686EF",
	"#6863E8",
	"#9959D8",
	"#D455A1",
	"#E45962",
	"#EE8543",
	"#D9A232",
	"#66A343",
	"#20A67E",
	"#199DAF",
	"#687D98",
];
const icons = {
	folderIcon: FolderIcon,
	codeIcon: CodeIcon,
	terminalIcon: TerminalIcon,
	layersIcon: LayersIcon,
	boltIcon: BoltIcon,
	botIcon: SmartToyIcon,
	cloudIcon: CloudIcon,
	globeIcon: PublicIcon,
	bookIcon: MenuBookIcon,
	toolsIcon: BuildIcon,
	homeIcon: HomeIcon,
	appsIcon: AppsIcon,
};
const emojis = ["🚀", "💡", "🌱", "🧩", "📦", "🎨", "🪐", "🎯", "🛠️", "🧪", "📚", "💎"];
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function emoji(value: string) {
	return (
		value.length <= 64 &&
		/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)/u.test(value) &&
		segmenter.segment(value).containing(0)?.segment === value
	);
}
function builtin(value: string): value is keyof typeof icons {
	return Object.hasOwn(icons, value);
}
// Validate even stored values before using the color as CSS.
function decode(raw: unknown) {
	if (typeof raw !== "string" || raw[7] !== ":") return;
	const color = raw.slice(0, 7),
		icon = raw.slice(8);
	if (/^#[0-9a-f]{6}$/i.test(color) && (builtin(icon) || icon === "initial" || emoji(icon))) return { color, icon };
}
function rowLook(row: RailRow) {
	if (row.kind !== "workspace" || row.workspaceKind !== Project.name || row.presence.kind !== "present") return;
	const value = row.presence.marks[appearance.name];
	return typeof value === "string" && decode(value) ? value : undefined;
}
export function ProjectGlyph({ value, name, small = false }: { value: string; name: string; small?: boolean }) {
	const { color, icon } = decode(value) ?? { color: colors[0], icon: "folderIcon" };
	const Icon = builtin(icon) ? icons[icon] : null;
	const initial =
		badge(name)
			.label.match(/[\p{L}\p{N}]/u)?.[0]
			?.toUpperCase() ?? "·";
	return (
		<span
			aria-hidden="true"
			className={styles.glyph}
			data-project-glyph={icon}
			data-small={small || undefined}
			style={{ color }}
		>
			{Icon ? <Icon /> : icon === "initial" ? <span>{initial}</span> : icon}
		</span>
	);
}
function ProjectIcon({ row }: { row: RailRow }) {
	return <ProjectGlyph value={rowLook(row) ?? ""} name={row.name} />;
}
export function useProjectRail(model: RailModel): RailModel {
	return useMemo(
		() => ({
			...model,
			look(row) {
				const base = model.look(row);
				// A session's row in the flat list starts with its name: its kind's icon says nothing a session's own mark
				// doesn't. (The Projects tree drops the disclosure fold too, in `withoutThings`, where things are hidden.)
				const quiet =
					row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name && base.lead === "icon"
						? { ...base, lead: "none" as const }
						: base;
				return rowLook(row) ? { ...quiet, icon: { kind: "row" as const, component: ProjectIcon } } : quiet;
			},
		}),
		[model],
	);
}
// The flat session feed carries each session's own marks, not its parent's.
const screen = sidebarPlugin.id("project-looks");
export function useProjectLooks(root: WorkspaceId) {
	const feed = useSelection(projects, { workspace: root, screen });
	const { overlap } = useAction();
	const rows = feed.kind === "ready" ? feed.rows : undefined;
	const more = feed.kind === "ready" && feed.moreAfter ? feed.more : undefined;
	const last = useRef<string>(undefined);
	const cursor = `${root}:${rows?.length}:${rows?.at(-1)?.row}`;
	useEffect(() => {
		if (!more) {
			last.current = undefined;
			return;
		}
		if (last.current !== cursor) {
			last.current = cursor;
			void overlap(more);
		}
	}, [more, overlap, cursor]);
	return useMemo(() => {
		const map = new Map<WorkspaceId, string>();
		for (const row of rows ?? []) {
			const raw = row.marks[appearance.name];
			if (typeof raw === "string" && decode(raw)) map.set(row.row, raw);
		}
		return map;
	}, [rows]);
}

type Target = { id: WorkspaceId; name: string; value: string | undefined };
let show: ((target: Target) => void) | undefined;
export const appearanceAction: RailAction = {
	id: sidebarPlugin.id("customize-project"),
	title: messages.message("appearance"),
	order: 70,
	icon: DrawIcon,
	appliesTo: (row) =>
		row.kind === "workspace" && row.workspaceKind === Project.name && row.presence.kind === "present",
	run: async (row) => {
		const target = { id: row.workspace, name: row.name, value: rowLook(row) };
		setTimeout(() => show?.(target), 0);
	},
};
export function AppearanceHost() {
	const [target, set] = useState<Target>();
	useEffect(() => {
		show = set;
		return () => {
			if (show === set) show = undefined;
		};
	}, []);
	return target ? <Picker key={target.id} target={target} close={() => set(undefined)} /> : null;
}
function Picker({ target, close }: { target: Target; close: () => void }) {
	const { t } = useMessages(messages);
	const { sheet, open } = useDialog(close);
	const hold = useHeld(MyMarks, {}, []);
	const writer = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(writer);
	const saved = decode(target.value);
	const [color, setColor] = useState(saved?.color ?? "#4686EF");
	const [symbol, setSymbol] = useState(saved?.icon ?? "folderIcon");
	const [custom, setCustom] = useState(emoji(symbol) && !emojis.includes(symbol) ? symbol : "");
	const mode = builtin(symbol) ? "builtin" : symbol === "initial" ? "initial" : "emoji";
	const icon = mode === "emoji" && custom ? custom.trim() : symbol;
	const valid = mode !== "emoji" || emoji(icon);
	const value = `${color}:${icon}`;
	async function save(next: string) {
		if (!writer) return;
		const result = await action.run((ctx) =>
			writer.plain.set({ workspace: target.id, row: target.id, mark: appearance.name, value: next }, ctx),
		);
		if (result.kind === "done") sheet.close();
	}
	if (!open) return null;
	return (
		<SheetFrame title={t("appearance")} onClose={sheet.close}>
			<div className={styles.picker} data-appearance-picker="">
				<div className={styles.preview}>
					<ProjectGlyph value={valid ? value : `${color}:folderIcon`} name={target.name} />
					<span>{target.name}</span>
				</div>
				<div className={styles.caption}>
					{t("projectColor")}
					<code>{color}</code>
				</div>
				<div className={styles.colors}>
					{colors.map((c) => (
						<button
							key={c}
							type="button"
							aria-label={c}
							title={c}
							aria-pressed={color === c}
							style={{ backgroundColor: c }}
							onClick={() => setColor(c)}
						>
							{color === c && <CheckIcon />}
						</button>
					))}
					<input
						aria-label={t("customColor")}
						title={t("customColor")}
						type="color"
						value={color}
						onChange={(e) => setColor(e.currentTarget.value.toUpperCase())}
					/>
				</div>
				<fieldset className={styles.tabs} aria-label={t("projectIcon")}>
					{(["builtin", "emoji", "initial"] as const).map((key) => (
						<button
							key={key}
							type="button"
							aria-pressed={mode === key}
							onClick={() => {
								if (key !== mode)
									setSymbol(key === "builtin" ? "folderIcon" : key === "emoji" ? "🚀" : "initial");
							}}
						>
							{key === "emoji" ? "Emoji" : t(key)}
						</button>
					))}
				</fieldset>
				{mode === "builtin" && (
					<div className={styles.options}>
						{Object.entries(icons).map(
							([key, Icon]) =>
								builtin(key) && (
									<button
										type="button"
										key={key}
										title={t(key)}
										aria-label={t(key)}
										aria-pressed={icon === key}
										onClick={() => setSymbol(key)}
									>
										<Icon />
									</button>
								),
						)}
					</div>
				)}
				{mode === "emoji" && (
					<>
						<div className={styles.options}>
							{emojis.map((e) => (
								<button
									type="button"
									key={e}
									aria-pressed={icon === e}
									onClick={() => {
										setCustom("");
										setSymbol(e);
									}}
								>
									{e}
								</button>
							))}
						</div>
						<input
							className={styles.entry}
							aria-invalid={!valid}
							maxLength={64}
							aria-label={t("customEmoji")}
							placeholder={t("customEmoji")}
							value={custom}
							onChange={(e) => setCustom(e.currentTarget.value)}
						/>
					</>
				)}
				<ErrorLine
					text={
						action.error ??
						(hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? t("unavailable") : undefined)
					}
				/>
				<div className={styles.footer}>
					<Button
						hierarchy="tertiary"
						disabled={!writer || action.pending || !target.value}
						onClick={() => void save("")}
					>
						{t("restoreLook")}
					</Button>
					<Button hierarchy="secondary" onClick={sheet.close}>
						{t("cancel")}
					</Button>
					<Button disabled={!writer || action.pending || !valid} onClick={() => void save(value)}>
						{t("saveLook")}
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}
