import { defineFacet, invalid, type SessionId, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AutoAwesomeIcon,
	createPortal,
	ErrorLine,
	pageHold,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useHost,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useRef, useState } from "react";
import { Board, type Config, Manual, messages, p, Settings } from "./plugin.ts";

// The rail menu can unmount as soon as the action starts. Own the request and
// feedback on the page instead so a regroup, navigation or menu close cannot cancel it.
let active: ((session: SessionId, title: string) => void) | undefined;
function Hold() {
	const host = useHost();
	const { overlap } = useAction();
	const { t } = useMessages(messages);
	const [notice, set] = useState<{ id: number; status: "generating" | "updated" | "same" | "failed"; text: string }>();
	const pending = useRef(new Set<SessionId>());
	const serial = useRef(0);
	useEffect(() => {
		const begin = (session: SessionId, title: string) => {
			if (pending.current.has(session)) return;
			const id = ++serial.current;
			pending.current.add(session);
			set({ id, status: "generating", text: title });
			void overlap((c) =>
				host.root(async (ctx) => {
					const ref = await ctx.get(Manual, { session });
					return ref.regenerate({}, ctx);
				}, c),
			)
				.then((r) => {
					if (serial.current !== id) return;
					set(
						r.kind === "failed"
							? { id, status: "failed", text: r.error }
							: { id, status: r.value.changed ? "updated" : "same", text: r.value.name },
					);
				})
				.finally(() => pending.current.delete(session));
		};
		active = begin;
		return () => {
			if (active === begin) active = undefined;
		};
	}, [host, overlap]);
	useEffect(() => {
		if (!notice || notice.status === "generating") return;
		const handle = setTimeout(() => set(undefined), notice.status === "updated" ? 4000 : 8000);
		return () => clearTimeout(handle);
	}, [notice]);
	if (!notice) return null;
	return createPortal(
		<div
			data-title-notice={notice.status}
			role={notice.status === "failed" ? "alert" : "status"}
			style={{
				position: "fixed",
				bottom: 24,
				left: "50%",
				transform: "translateX(-50%)",
				zIndex: 10000,
				maxWidth: "min(92vw,28rem)",
				background: "var(--semantic-color-background-canvas,Canvas)",
				color: "var(--semantic-color-text-primary,CanvasText)",
				border: "1px solid var(--semantic-color-border-secondary,#8886)",
				borderRadius: 12,
				boxShadow: "0 4px 20px #0003",
				padding: "12px 16px",
				fontSize: ".85rem",
				overflowWrap: "anywhere",
			}}
		>
			<button
				type="button"
				aria-label={t("close")}
				style={{
					float: "right",
					marginLeft: 12,
					background: "none",
					color: "inherit",
					border: 0,
					cursor: "pointer",
				}}
				onClick={() => set(undefined)}
			>
				×
			</button>
			<strong>{t(notice.status)}</strong>
			<div style={{ marginTop: 4, opacity: 0.8, maxHeight: "6em", overflow: "auto" }}>{notice.text}</div>
		</div>,
		document.body,
	);
}
const fields = [] as const;
function Options({ readOnly }: ThingSettingsProps<typeof Settings>) {
	const { t } = useMessages(messages);
	const board = useHeld(Board, {}, fields);
	const ref = board.kind === "ready" ? board.held.plain : undefined;
	const { run, error, pending } = useAction(ref);
	const [data, set] = useState<Config>();
	const [saved, mark] = useState(false);
	useEffect(() => {
		if (!ref) return;
		let live = true;
		void run((ctx) => ref.read({}, ctx)).then((r) => {
			if (live && r.kind === "done") set(r.value);
		});
		return () => {
			live = false;
		};
	}, [ref, run]);
	if (board.kind === "failed") return <ErrorLine text={board.error} />;
	if (board.kind === "unavailable") return <p>{t("owners")}</p>;
	if (!data || !ref) return error ? <ErrorLine text={error} /> : <p>{t("loading")}</p>;
	function update(delta: Partial<Config>) {
		mark(false);
		set((old) => (old ? { ...old, ...delta } : old));
	}
	return (
		<fieldset disabled={readOnly || pending} style={{ border: 0, display: "grid", gap: 14, padding: 0 }}>
			<label>
				<input type="checkbox" checked={data.enabled} onChange={(e) => update({ enabled: e.target.checked })} />{" "}
				{t("enable")}
			</label>
			<label>
				<input type="checkbox" checked={data.updates} onChange={(e) => update({ updates: e.target.checked })} />{" "}
				{t("updates")}
			</label>
			<label>
				{t("mode")}{" "}
				<select value={data.mode} onChange={(e) => update({ mode: e.target.value as Config["mode"] })}>
					<option value="local">{t("local")}</option>
					<option value="cheap">{t("cheap")}</option>
					<option value="custom">{t("custom")}</option>
				</select>
			</label>
			{data.mode === "custom" && (
				<label>
					{t("id")}{" "}
					<input
						maxLength={160}
						value={data.model}
						placeholder={t("hint")}
						onChange={(e) => update({ model: e.target.value })}
					/>
				</label>
			)}
			<p>{t("note")}</p>
			<button
				type="button"
				disabled={data.mode === "custom" && !data.model.trim()}
				onClick={() => {
					void run((ctx) => ref.save(data, ctx)).then((r) => {
						if (r.kind === "done") mark(true);
					});
				}}
			>
				{saved ? t("saved") : t("save")}
			</button>
			{error && <ErrorLine text={error} />}
		</fieldset>
	);
}
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, Hold);
	thingPage(self, Settings, {
		title: messages.message("title"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		settings: { component: Options },
	});
	self.contribute(CodingRailActions, [
		{
			id: p.id("again"),
			order: 35,
			title: messages.message("again"),
			icon: AutoAwesomeIcon,
			appliesTo: (r) => r.kind === "workspace" && r.workspaceKind === SessionWorkspace.name,
			async run(row) {
				if (!active || row.kind !== "workspace")
					throw invalid("args", "No session", { message: messages.message("failed") });
				active(sessionOf(row.workspace), row.name);
			},
		},
	]);
});
