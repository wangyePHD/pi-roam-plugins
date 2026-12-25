// The "New project" dialog: a form of this plugin's own in place of the add sheet's project step. Name, the folder the
// project works in (browsed here, with a new folder made in place), the model new sessions start with and whether the
// project is private. Creating calls the coding app's own workspace make, then opens the made project.

import type { FolderPath, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project, type ProjectInput } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files, type FilesCompleted } from "@earendil-works/pi-roam/v1/files";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	AddIcon,
	ArrowBackIcon,
	ArrowUpwardIcon,
	CheckIcon,
	ChevronRightIcon,
	CloseIcon,
	ComputerIcon,
	createPortal,
	ErrorLine,
	FolderIcon,
	FolderOpenIcon,
	HomeIcon,
	LockIcon,
	useAction,
	useHeld,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useState } from "react";
import { useImeGuard } from "./ime.ts";
import { messages } from "./messages.ts";
import styles from "./project-dialog.module.css";

/** What a machine's `Files` hold reads: its home folder and how far the person reaches. */
const FILES_READ = ["home", "access"] as const;

/** The dialog: `onMade` gets the made project's workspace; `onClose` when it ended without one. */
export function NewProjectDialog({
	workspace,
	onClose,
	onMade,
}: {
	readonly workspace: WorkspaceId;
	readonly onClose: () => void;
	readonly onMade: (made: WorkspaceId) => void;
}) {
	const { t } = useMessages(messages);
	const nameId = useId();
	const [name, setName] = useState("");
	const [touched, setTouched] = useState(false);
	const [folder, setFolder] = useState<Location | null>(null);
	const [view, setView] = useState<"form" | "folder">("form");
	const [priv, setPriv] = useState(false);
	const heldModels = useSessionModels(workspace, "new");
	const models = heldModels.kind === "ready" ? heldModels.rows : undefined;
	const nearest = useNearestDefaults(workspace);
	const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
	// Untouched, the model is the nearest readable defaults' and that is what is sent.
	const [model, setModel] = useState<ModelChoice | null | undefined>(undefined);
	const shownModel = model === undefined ? (defaults?.model ?? null) : model;
	const held = useWorkspace(workspace, ["info"]);
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	const action = useAction(held.kind === "ready" ? held.held : undefined);
	const pending = action.pending;

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
			if (view === "folder") setView("form");
			else onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose, view]);

	const missing =
		folder === null
			? t("needFolder")
			: name.trim() === ""
				? t("needName")
				: make === undefined
					? t("cannotCreate")
					: undefined;
	const submit = () => {
		if (missing !== undefined || folder === null || make === undefined || pending) return;
		const input: ProjectInput = {
			folder: folder.folder,
			machine: folder.machine,
			model: shownModel,
			...(priv ? { private: true } : {}),
		};
		const projectName = name.trim();
		void action.run(async (ctx) => {
			const made = await make.makeWorkspace({ kind: Project.name, name: projectName, input }, ctx);
			onMade(made.workspace);
		});
	};

	const panel = (
		// biome-ignore lint/a11y/noStaticElementInteractions: a press on the backdrop closes the dialog.
		<div
			className={styles.backdrop}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !pending) onClose();
			}}
			role="presentation"
		>
			<div aria-label={t("newProject")} aria-modal="true" className={styles.panel} role="dialog">
				{view === "folder" ? (
					<>
						<header className={styles.header}>
							<button
								aria-label={t("back")}
								className={styles.back}
								onClick={() => setView("form")}
								type="button"
							>
								<ArrowBackIcon />
							</button>
							<div className={styles.heading}>
								<h2 className={styles.title}>{t("pickFolderTitle")}</h2>
								<p className={styles.subtitle}>{t("chooseFolderHint")}</p>
							</div>
							<button aria-label={t("close")} className={styles.close} onClick={onClose} type="button">
								<CloseIcon />
							</button>
						</header>
						<div className={styles.body}>
							<FolderChooser
								initial={folder}
								onCancel={() => setView("form")}
								onPick={(picked) => {
									setFolder(picked);
									setView("form");
									if (!touched || name.trim() === "") {
										setName(baseName(picked.folder));
										setTouched(false);
									}
								}}
								workspace={workspace}
							/>
						</div>
					</>
				) : (
					<>
						<header className={styles.header}>
							<span className={styles.mark}>
								<FolderOpenIcon />
							</span>
							<div className={styles.heading}>
								<h2 className={styles.title}>{t("newProject")}</h2>
								<p className={styles.subtitle}>{t("newProjectSubtitle")}</p>
							</div>
							<button aria-label={t("close")} className={styles.close} onClick={onClose} type="button">
								<CloseIcon />
							</button>
						</header>
						<div className={styles.body}>
							<div className={styles.field}>
								<label className={styles.label} htmlFor={nameId}>
									{t("projectName")}
								</label>
								<input
									className={styles.input}
									id={nameId}
									onChange={(event) => {
										setName(event.target.value);
										setTouched(true);
									}}
									placeholder={t("projectNamePlaceholder")}
									spellCheck={false}
									type="text"
									value={name}
								/>
							</div>
							<div className={styles.field}>
								<span className={styles.label}>{t("location")}</span>
								<button
									className={styles.folder}
									data-new-project-folder=""
									onClick={() => setView("folder")}
									type="button"
								>
									<span className={styles.folderIcon}>
										<FolderIcon />
									</span>
									<span className={styles.folderText}>
										{folder === null ? (
											<span className={styles.placeholder}>{t("noFolder")}</span>
										) : (
											<span className={styles.folderPath}>{folder.folder}</span>
										)}
									</span>
									<span className={styles.folderAction}>
										{folder === null ? t("chooseFolder") : t("changeFolder")}
										<ChevronRightIcon />
									</span>
								</button>
							</div>
							<div className={styles.inlineRow}>
								<span className={styles.label}>{t("model")}</span>
								<div className={styles.modelPicker}>
									<ModelPicker models={models} onChange={setModel} value={shownModel} variant="field" />
								</div>
							</div>
							<label className={styles.switchRow}>
								<span className={styles.switchText}>
									<span className={styles.switchTitle}>
										<LockIcon />
										{t("privateTitle")}
									</span>
									<span className={styles.switchHint}>{t("privateHint")}</span>
								</span>
								<input
									checked={priv}
									className={styles.switch}
									onChange={(event) => setPriv(event.target.checked)}
									type="checkbox"
								/>
							</label>
							{nearest.kind === "failed" ? <ErrorLine text={nearest.error} /> : null}
							{heldModels.kind === "failed" ? <ErrorLine text={heldModels.error} /> : null}
							{action.error === undefined ? null : (
								<div className={styles.error} role="alert">
									{action.error}
								</div>
							)}
						</div>
						<footer className={styles.footer}>
							<span className={styles.note}>{missing === undefined ? "" : missing}</span>
							<div className={styles.buttons}>
								<button className={styles.secondary} disabled={pending} onClick={onClose} type="button">
									{t("cancel")}
								</button>
								<button
									className={styles.primary}
									data-new-project-create=""
									disabled={missing !== undefined || pending}
									onClick={submit}
									type="button"
								>
									{pending ? t("creating") : t("create")}
								</button>
							</div>
						</footer>
					</>
				)}
			</div>
		</div>
	);
	return createPortal(panel, document.body);
}

/** The folder chooser: a machine on top, the folders of the folder shown below, a new folder made in place. */
function FolderChooser({
	workspace,
	initial,
	onPick,
	onCancel,
}: {
	readonly workspace: WorkspaceId;
	readonly initial: Location | null;
	readonly onPick: (location: Location) => void;
	readonly onCancel: () => void;
}) {
	const { t } = useMessages(messages);
	const machinesHold = useMachines(workspace);
	const usable = machinesHold.kind === "ready" ? machinesHold.rows.filter((row) => row.access === "use") : [];
	const devices = useThings(workspace, { kind: ThisDevice });
	const device = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;
	const [chosen, setChosen] = useState<MachineId>();
	const machine = chosen ?? (usable.some((row) => row.machine === device) ? device : undefined) ?? usable[0]?.machine;
	const start = initial !== null && initial.machine === machine ? initial.folder : undefined;
	return (
		<div className={styles.chooser}>
			{usable.length > 1 && machine !== undefined ? (
				<div className={styles.machineRow}>
					<ComputerIcon />
					<select
						aria-label={t("machine")}
						className={styles.machineSelect}
						onChange={(event) => setChosen(event.target.value as MachineId)}
						value={machine}
					>
						{usable.map((row) => (
							<option key={row.machine} value={row.machine}>
								{row.name}
							</option>
						))}
					</select>
				</div>
			) : null}
			{machine === undefined ? (
				<p className={styles.status}>
					{machinesHold.kind === "failed"
						? machinesHold.error
						: machinesHold.kind === "unavailable"
							? (machinesHold.why ?? t("noMachines"))
							: machinesHold.kind === "ready"
								? t("noMachines")
								: t("loadingFolders")}
				</p>
			) : (
				<MachineFolders
					initialPath={start}
					key={machine}
					machine={machine}
					onCancel={onCancel}
					onPick={onPick}
					workspace={workspace}
				/>
			)}
		</div>
	);
}

/** One machine's folders: browse, make a folder, use the folder shown. */
function MachineFolders({
	workspace,
	machine,
	initialPath,
	onPick,
	onCancel,
}: {
	readonly workspace: WorkspaceId;
	readonly machine: MachineId;
	readonly initialPath: string | undefined;
	readonly onPick: (location: Location) => void;
	readonly onCancel: () => void;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Files, { workspace, machine }, FILES_READ);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const homeRead = hold.kind === "ready" ? hold.held.data.home : undefined;
	const home = homeRead?.kind === "found" ? homeRead.home : undefined;
	const access = hold.kind === "ready" ? hold.held.data.access : undefined;
	const { overlap } = useAction(files);
	const creator = useAction(files);
	const [path, setPath] = useState<string | undefined>(initialPath);
	const [entries, setEntries] = useState<FilesCompleted["entries"]>();
	const [listed, setListed] = useState<string>();
	const [listError, setListError] = useState<string>();
	const [making, setMaking] = useState(false);
	const [newName, setNewName] = useState("");
	const ime = useImeGuard();

	const folder = path ?? home;
	useEffect(() => {
		if (files === undefined || folder === undefined) return;
		let live = true;
		setEntries(undefined);
		setListed(undefined);
		setListError(undefined);
		void overlap((ctx) => files.complete({ folder, prefix: "" }, ctx)).then((answer) => {
			if (!live) return;
			if (answer.kind === "done") {
				setEntries(answer.value.entries);
				setListed(answer.value.folder);
			} else {
				setListError(answer.error);
			}
		});
		return () => {
			live = false;
		};
	}, [files, folder, overlap]);

	const shown = listed ?? folder;
	const up = parentOf(shown);
	const dirs = (entries ?? []).filter((entry) => entry.kind === "directory");
	const canMake = access?.kind === "use";

	const create = () => {
		const name = newName.trim();
		if (files === undefined || shown === undefined || name === "" || name.includes("/") || creator.pending) return;
		const target = shown.endsWith("/") ? `${shown}${name}` : `${shown}/${name}`;
		void creator.run(async (ctx) => {
			const made = await files.makeFolder({ path: target }, ctx);
			setNewName("");
			setMaking(false);
			setPath(made);
		});
	};
	const onNewNameKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (ime.composing(event)) return;
		if (event.key === "Enter") {
			event.preventDefault();
			create();
		} else if (event.key === "Escape") {
			event.preventDefault();
			setMaking(false);
			setNewName("");
		}
	};

	if (hold.kind === "loading") return <p className={styles.status}>{t("loadingFolders")}</p>;
	if (hold.kind === "failed" || hold.kind === "unavailable") {
		return (
			<p className={styles.status} role="alert">
				{hold.kind === "failed" ? hold.error : hold.why}
			</p>
		);
	}
	if (homeRead?.kind === "failed") {
		return (
			<p className={styles.status} role="alert">
				{homeRead.details}
			</p>
		);
	}
	return (
		<div className={styles.browser}>
			<div className={styles.toolbar}>
				<button
					aria-label={t("home")}
					className={styles.tool}
					onClick={() => {
						setPath(undefined);
						setMaking(false);
					}}
					title={t("home")}
					type="button"
				>
					<HomeIcon />
				</button>
				<button
					aria-label={t("up")}
					className={styles.tool}
					disabled={up === undefined}
					onClick={() => {
						if (up !== undefined) setPath(up);
						setMaking(false);
					}}
					title={t("up")}
					type="button"
				>
					<ArrowUpwardIcon />
				</button>
				<span className={styles.crumb} title={shown}>
					{shown === undefined ? "" : shortPath(shown, home)}
				</span>
				{canMake ? (
					<button
						className={styles.newFolder}
						data-new-folder=""
						disabled={shown === undefined}
						onClick={() => setMaking(true)}
						type="button"
					>
						<AddIcon />
						{t("newFolder")}
					</button>
				) : null}
			</div>
			{making ? (
				<div className={styles.makeRow}>
					<input
						// biome-ignore lint/a11y/noAutofocus: the field asks for the new folder's name.
						autoFocus
						aria-label={t("folderNamePlaceholder")}
						className={styles.input}
						disabled={creator.pending}
						{...ime.handlers}
						onChange={(event) => setNewName(event.target.value)}
						onKeyDown={onNewNameKey}
						placeholder={t("folderNamePlaceholder")}
						spellCheck={false}
						type="text"
						value={newName}
					/>
					<button
						className={styles.smallPrimary}
						data-new-folder-create=""
						disabled={newName.trim() === "" || creator.pending}
						onClick={create}
						type="button"
					>
						<CheckIcon />
						{t("createFolder")}
					</button>
					<button
						className={styles.smallGhost}
						disabled={creator.pending}
						onClick={() => {
							setMaking(false);
							setNewName("");
						}}
						type="button"
					>
						{t("cancel")}
					</button>
				</div>
			) : null}
			{creator.error === undefined ? null : (
				<div className={styles.inlineError} role="alert">
					{creator.error}
				</div>
			)}
			<div className={styles.list}>
				{listError !== undefined ? (
					<div className={styles.inlineError} role="alert">
						{listError}
					</div>
				) : entries === undefined ? (
					<p className={styles.status}>{t("loadingFolders")}</p>
				) : dirs.length === 0 ? (
					<p className={styles.status}>{t("noSubfolders")}</p>
				) : (
					dirs.map((entry) => {
						const target = entry.placed ?? joinPath(shown ?? home ?? "", entry.name);
						return (
							<button
								className={styles.folderRow}
								key={entry.name}
								onClick={() => {
									setPath(target);
									setMaking(false);
								}}
								type="button"
							>
								<span className={styles.folderIcon}>
									<FolderIcon />
								</span>
								<span className={styles.folderName}>{entry.name}</span>
								<ChevronRightIcon className={styles.chevron} />
							</button>
						);
					})
				)}
			</div>
			{shown === undefined ? null : (
				<div className={styles.pickedPath} title={shown}>
					{t("selectedFolder")}: <span>{shortPath(shown, home)}</span>
				</div>
			)}
			<div className={styles.chooserFoot}>
				<button className={styles.secondary} onClick={onCancel} type="button">
					{t("cancel")}
				</button>
				<button
					className={styles.primary}
					data-new-folder-use=""
					disabled={shown === undefined || entries === undefined}
					onClick={() => {
						if (shown !== undefined) onPick({ machine, folder: shown as FolderPath });
					}}
					type="button"
				>
					<FolderOpenIcon />
					{t("useThisFolder")}
				</button>
			</div>
		</div>
	);
}

/** The folder's parent, `undefined` at the root. */
function parentOf(folder: string | undefined): string | undefined {
	if (folder === undefined) return undefined;
	const trimmed = folder.length > 1 && folder.endsWith("/") ? folder.slice(0, -1) : folder;
	const at = trimmed.lastIndexOf("/");
	if (at < 0) return undefined;
	return at === 0 ? "/" : trimmed.slice(0, at);
}

function joinPath(folder: string, name: string): string {
	return folder.endsWith("/") ? `${folder}${name}` : `${folder}/${name}`;
}

/** The last part of a path. */
function baseName(path: string): string {
	const parts = path.split("/").filter((part) => part !== "");
	return parts.at(-1) ?? "";
}

/** `folder` as `~` or `~/…` below `home`, else as it is. */
function shortPath(folder: string, home: string | undefined): string {
	if (home === undefined) return folder;
	if (folder === home) return "~";
	const prefix = home.endsWith("/") ? home : `${home}/`;
	return folder.startsWith(prefix) ? `~/${folder.slice(prefix.length)}` : folder;
}
