// The Global panel: Pi's own things (Session defaults, Skills, Prompt templates, model providers…) behind one button
// instead of a long list under the projects. Rows draw through the coding app's own `RailRowView`, so they open,
// select, drag and carry their native menu; only where they are listed changes. The Projects tree leaves every level's
// things out (`withoutThings`): it lists places and sessions only, and the Global panel reads the untouched model.

import { Button, SideNavigation, Text } from "@earendil-works/elanor-react";
import { thingsMessages } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type GroupedRows,
	KeyboardArrowDownIcon,
	SubdirectoryArrowRightIcon,
	useMessages,
	VisibilityOffIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type LevelThings, type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type ComponentType, type CSSProperties, type ReactNode, useMemo, useState } from "react";
import styles from "./global-things.module.css";
import { messages } from "./messages.ts";

/** A thing's row. */
type ThingRow = Extract<RailRow, { readonly kind: "thing" }>;
/** A level's things of one kind or interface, with their group (key, title, icon). */
type ThingGroup = GroupedRows<ThingRow>;

/** Pi's own things as the model answers them when it lists none: nothing to draw, so the tree draws no label either. */
const NONE: LevelThings = { kind: "ready", content: [], here: [], above: [], aboveCount: 0, hidden: [] };

/** Pi's name for its own level, as the native rail labels it ("Global"). */
export function useGlobalTitle(): string {
	const { t } = useMessages(thingsMessages);
	return t("root");
}

/**
 * The tree's model with every level's things left out: the Projects list shows places and sessions only (a project's
 * Session defaults and inherited things included). Folds belong to places alone, so no session shows a chevron for
 * things that are not drawn. The Global panel still reads `model` itself.
 */
export function withoutThings(model: RailModel): RailModel {
	return useMemo(
		() => ({
			...model,
			thingsShown: "none" as const,
			things() {
				return NONE;
			},
			sessionThings() {
				return NONE;
			},
			folds: (row) => model.holdsOwn(row),
			look(row) {
				const look = model.look(row);
				return row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name && look.lead === "disclosure"
					? { ...look, lead: "none" as const }
					: look;
			},
		}),
		[model],
	);
}

/** Pi's own things as a second-level panel: its content, its things by group, then those from above and the disabled. */
export function GlobalPanel({ model }: { readonly model: RailModel }) {
	const { t } = useMessages(messages);
	const title = useGlobalTitle();
	const pi = model.rootPath[0] ?? model.root;
	const path = useMemo(() => [pi], [pi]);
	const all = model.things(pi, path, model.source.useThings(pi), model.source.useGrouping());
	const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
	const toggle = (key: string) =>
		setOpen((old) => {
			const next = new Set(old);
			if (!next.delete(key)) next.add(key);
			return next;
		});
	const group = (among: "here" | "above") => (each: ThingGroup) => {
		const key = `${among}:${each.group.key}`;
		return <GroupItems group={each} key={key} model={model} onToggle={() => toggle(key)} open={open.has(key)} />;
	};
	return (
		<SideNavigation.Root aria-label={title} className={styles.list} data-sidebar-global="">
			<SideNavigation.List>
				{all.kind === "loading" ? (
					<SideNavigation.Item>
						<Text className={styles.quiet}>{t("loading")}</Text>
					</SideNavigation.Item>
				) : all.kind === "failed" ? (
					<SideNavigation.Item>
						<ErrorLine text={all.error} />
					</SideNavigation.Item>
				) : (
					<>
						{all.content.map((row) => (
							<ThingItem key={row.thing} model={model} row={row} />
						))}
						{all.here.map(group("here"))}
						{all.aboveCount === 0 ? null : (
							<Fold
								count={all.aboveCount}
								kind="above"
								onToggle={() => toggle("above")}
								open={open.has("above")}
							>
								{all.above.map(group("above"))}
							</Fold>
						)}
						{all.hidden.length === 0 ? null : (
							<Fold
								count={all.hidden.length}
								kind="hidden"
								onToggle={() => toggle("hidden")}
								open={open.has("hidden")}
							>
								{all.hidden.map((row) => (
									<ThingItem key={row.thing} model={model} row={row} />
								))}
							</Fold>
						)}
					</>
				)}
			</SideNavigation.List>
		</SideNavigation.Root>
	);
}

/** A thing's item: its native row. */
function ThingItem({ row, model }: { readonly row: ThingRow; readonly model: RailModel }) {
	return (
		<SideNavigation.Item data-sidebar-global-thing={row.thing}>
			<RailRowView model={model} row={row} />
		</SideNavigation.Item>
	);
}

/** A group of things: one thing its row; more a fold line (its kind's or heading's icon, title and count) over them. */
function GroupItems({
	group: { group, rows },
	model,
	open,
	onToggle,
}: {
	readonly group: ThingGroup;
	readonly model: RailModel;
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	const [only] = rows;
	// Keyed by its thing: another thing alone in the group is another item (no menu or dialog state of the first).
	if (rows.length === 1 && only !== undefined) return <ThingItem key={only.thing} model={model} row={only} />;
	return (
		<SideNavigation.Item data-sidebar-global-group={group.key}>
			<FoldLine Icon={group.icon} count={rows.length} onToggle={onToggle} open={open} title={group.title} />
			{open ? (
				<Nested>
					<SideNavigation.List>
						{rows.map((row) => (
							<ThingItem key={row.thing} model={model} row={row} />
						))}
					</SideNavigation.List>
				</Nested>
			) : null}
		</SideNavigation.Item>
	);
}

/** One fold of Pi's things: those from above, the disabled ones; its rows below it while open. */
function Fold({
	kind,
	count,
	open,
	onToggle,
	children,
}: {
	readonly kind: "above" | "hidden";
	readonly count: number;
	readonly open: boolean;
	readonly onToggle: () => void;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<SideNavigation.Item className={styles.muted}>
			<FoldLine
				Icon={kind === "above" ? SubdirectoryArrowRightIcon : VisibilityOffIcon}
				count={count}
				onToggle={onToggle}
				open={open}
				title={t(kind === "above" ? "inherited" : "disabled")}
			/>
			{open ? (
				<Nested>
					<SideNavigation.List>{children}</SideNavigation.List>
				</Nested>
			) : null}
		</SideNavigation.Item>
	);
}

/** What opens below a fold line, one level in: the native rows indent by their block's `--rail-depth`. */
function Nested({ children }: { readonly children: ReactNode }) {
	return <div style={{ "--rail-depth": 1 } as CSSProperties}>{children}</div>;
}

/** A line that folds rows below it: its icon, its title, its count and a caret (› folded, ⌄ open). One button. */
function FoldLine({
	title,
	Icon,
	count,
	open,
	onToggle,
}: {
	readonly title: string;
	readonly Icon: ComponentType;
	readonly count: number;
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	return (
		<Button aria-expanded={open} className={styles.foldLine} hierarchy="tertiary" onClick={onToggle}>
			<span className={styles.foldIcon}>
				<Icon />
			</span>
			<span className={styles.foldName}>{title}</span>
			<span className={styles.foldEnd}>
				<span className={styles.foldCount}>{count}</span>
				<span aria-hidden className={styles.foldChevron}>
					<KeyboardArrowDownIcon />
				</span>
			</span>
		</Button>
	);
}
