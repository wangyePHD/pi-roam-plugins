import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { type PlainAccess, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CHAT_SCOPE } from "./appearance.tsx";
import { FileActions } from "./file-actions.tsx";
import { quotaOf, quotaStatus, refreshRing } from "./quota.ts";
import { LiveUsage, type Usage } from "./usage-contract.ts";

const faces = { off: "🌙", minimal: "🌱", low: "💡", medium: "🤔", high: "🧠", xhigh: "🚀", max: "⚡" };
const zh = () => (document.documentElement.lang || navigator.language).toLowerCase().startsWith("zh");
const owners = new WeakMap<HTMLElement, HTMLElement>();
const ringSelector = '[data-coding-rail-foot] [data-limits-ring="openai-codex"]';

/** Use the composer's own address (never infer the session from the selected rail row). */
export function FooterTools({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <Tools key={`${session}/${conversation}`} session={session} conversation={conversation} />;
}

type Address = { session: SessionId; conversation: ConversationKey };
function Tools({ session, conversation }: Address) {
	const marker = useRef<HTMLSpanElement>(null);
	const [group, setGroup] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const footer = marker.current?.closest<HTMLElement>("[data-composer-footer]");
		if (!footer?.closest(CHAT_SCOPE)) return;
		// Only decorate a native picker in our own footer. Avoid overriding ComposerFooterView.
		const find = () =>
			setGroup(footer.querySelector<HTMLElement>("[data-providers-model-trigger]")?.parentElement ?? null);
		const observer = new MutationObserver(find);
		observer.observe(footer, { childList: true, subtree: true });
		find();
		return () => observer.disconnect();
	}, []);
	return (
		<>
			<span hidden ref={marker} />
			<FileActions session={session} conversation={conversation} />
			{group && createPortal(<Controls session={session} conversation={conversation} group={group} />, group)}
		</>
	);
}

function Controls({ session, conversation, group }: Address & { group: HTMLElement }) {
	const choice = useHeld(ConversationChoice, { session, conversation }, ["model"]);
	const agent = useSessionAgent(session, []);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const model = choice.kind === "ready" ? choice.held.data.model : null;
	const [picker, setPicker] = useState<HTMLElement | null>(null);
	const [gpt, setGpt] = useState(false);
	useLayoutEffect(() => {
		const sync = () => {
			setPicker(group.querySelector<HTMLElement>("[data-providers-thinking]"));
			const name = group.querySelector("[data-providers-name]")?.textContent ?? "";
			setGpt(/\b(?:gpt|codex|openai|o[134])\b/i.test(name));
		};
		const observer = new MutationObserver(sync);
		observer.observe(group, { childList: true, characterData: true, subtree: true });
		sync();
		return () => observer.disconnect();
	}, [group]);
	return (
		<>
			<Account gpt={gpt} provider={model?.provider} />
			{model && picker && configure && (
				<LevelSlider
					key={`${model.provider}/${model.model}`}
					model={model}
					picker={picker}
					save={(thinking, ctx) => configure.setModel({ conversation, model: { ...model, thinking } }, ctx)}
				/>
			)}
		</>
	);
}

type Level = ModelChoice["thinking"];
function LevelSlider({
	model,
	picker,
	save,
}: {
	model: ModelChoice;
	picker: HTMLElement;
	save: (level: Level, ctx: Context) => Promise<unknown>;
}) {
	const action = useAction();
	const [preview, setPreview] = useState<Level>();
	const dragging = useRef(false);
	const cancelled = useRef(false);
	const level = preview ?? model.thinking;
	const index = THINKING_LEVELS.indexOf(level);
	const last = THINKING_LEVELS.length - 1;
	const label = zh() ? "思考程度" : "Thinking level";
	useLayoutEffect(() => {
		picker.dataset.tswyLevel = faces[level];
		if (preview) picker.dataset.tswyPreview = level;
		return () => {
			picker.removeAttribute("data-tswy-level");
			picker.removeAttribute("data-tswy-preview");
		};
	}, [level, preview, picker]);
	function cancel() {
		dragging.current = false;
		setPreview(undefined);
	}
	function commit(next: Level | undefined) {
		dragging.current = false;
		if (
			!next ||
			next === model.thinking ||
			action.pending ||
			!picker.isConnected ||
			picker.matches(':disabled,[aria-disabled="true"]')
		) {
			cancel();
			return;
		}
		setPreview(next);
		void action.run((ctx) => save(next, ctx)).then(() => setPreview(undefined));
	}
	return (
		<span
			data-tswy-scale=""
			style={{ "--tswy-stops": last, "--tswy-level": `${(100 * index) / last}%` } as CSSProperties}
		>
			<input
				type="range"
				min={0}
				max={last}
				step={1}
				value={index}
				aria-label={label}
				aria-valuetext={level}
				title={`${label} · ${level}`}
				aria-busy={action.pending}
				onPointerDown={(e) => {
					if (e.button === 0 && !action.pending) {
						cancelled.current = false;
						dragging.current = true;
						e.currentTarget.setPointerCapture(e.pointerId);
					}
				}}
				onChange={(e) => {
					const next = THINKING_LEVELS[e.currentTarget.valueAsNumber];
					if (cancelled.current) return;
					if (dragging.current) setPreview(next);
					else if (!action.pending) commit(next);
				}}
				onPointerUp={(e) => {
					cancelled.current = false;
					if (dragging.current) commit(THINKING_LEVELS[e.currentTarget.valueAsNumber]);
				}}
				onPointerCancel={cancel}
				onLostPointerCapture={() => {
					cancelled.current = false;
					if (dragging.current) cancel();
				}}
				onKeyDown={(e) => {
					if (e.key === "Escape" && dragging.current) {
						cancelled.current = true;
						cancel();
					}
				}}
			/>
			{action.error && (
				<span role="alert" title={action.error}>
					!
				</span>
			)}
		</span>
	);
}

function GptMark() {
	return (
		<svg data-tswy-gpt="" viewBox="0 0 24 24" aria-hidden="true">
			{[0, 60, 120, 180, 240, 300].map((angle) => (
				<path key={angle} transform={`rotate(${angle} 12 12)`} d="M9.5 13.45V7A4.8 4.8 0 0 1 19.1 7" />
			))}
		</svg>
	);
}

/** The real Limits button stays owned by its original portal (including click, focus and reset details). */
function LimitsAccount({ gpt, provider }: SourceProps) {
	const [status, setStatus] = useState<string | null>(null);
	const slot = useRef<HTMLSpanElement>(null);
	const [summary, setSummary] = useState<string | null>(null);
	const [multiple, setMultiple] = useState(false);
	useLayoutEffect(() => {
		const anchor = slot.current;
		const footer = anchor?.closest<HTMLElement>("[data-composer-footer]");
		if (!anchor || !footer) return;
		let ring: HTMLElement | undefined;
		let frame = 0;
		function restore() {
			if (ring && owners.get(ring) === anchor) {
				owners.delete(ring);
				ring.removeAttribute("data-tswy-docked");
				ring.style.removeProperty("--tswy-ring-x");
				ring.style.removeProperty("--tswy-ring-y");
			}
			anchor?.removeAttribute("data-occupied");
			ring = undefined;
		}
		const place = () => {
			frame = 0;
			const foot = document.querySelector("[data-coding-rail-foot]");
			if (foot !== watched) {
				updates.disconnect();
				if (foot)
					updates.observe(foot, {
						subtree: true,
						childList: true,
						attributes: true,
						attributeFilter: ["aria-label", "data-limits-status", "data-limits-provider"],
					});
				watched = foot;
			}
			const rings = document.querySelectorAll<HTMLElement>(ringSelector);
			const only = rings.length === 1 ? rings[0] : undefined;
			const next =
				only?.dataset.limitsProvider && gpt && provider !== only.dataset.limitsProvider ? undefined : only;
			setStatus(next?.dataset.limitsStatus ?? null);
			if (ring !== next) restore();
			setSummary(next?.getAttribute("aria-label") ?? null);
			setMultiple(rings.length > 1);
			const r = anchor.getBoundingClientRect();
			if (!next || !r.width || window.innerWidth < 640 || r.left < 0 || r.top < 0 || r.bottom > window.innerHeight) {
				restore();
				return;
			}
			ring = next;
			owners.set(next, anchor);
			next.style.setProperty("--tswy-ring-x", `${r.left}px`);
			next.style.setProperty("--tswy-ring-y", `${r.top}px`);
			next.setAttribute("data-tswy-docked", "");
			const pos = next.getBoundingClientRect();
			if (!pos.width || Math.abs(pos.x - r.left) > 1 || Math.abs(pos.y - r.top) > 1) {
				restore();
				return;
			}
			anchor.setAttribute("data-occupied", "");
		};
		const schedule = () => {
			if (!frame) frame = requestAnimationFrame(place);
		};
		const layout = new MutationObserver(schedule);
		layout.observe(anchor, { attributes: true, attributeFilter: ["data-other"] });
		const sizes = new ResizeObserver(schedule);
		const rail = document.querySelector("[data-coding-sidebar]");
		for (const node of [anchor, anchor.parentElement, footer, footer.closest(CHAT_SCOPE), rail])
			if (node) sizes.observe(node);
		const updates = new MutationObserver(schedule);
		let watched: Element | null = null;
		window.addEventListener("resize", schedule);

		place();
		return () => {
			updates.disconnect();
			layout.disconnect();
			sizes.disconnect();
			window.removeEventListener("resize", schedule);

			cancelAnimationFrame(frame);
			restore();
		};
	}, [gpt, provider]);

	const label = quotaStatus(status, zh());
	const clickable = !!status && !!provider && gpt;
	const quota = label ? undefined : quotaOf(summary);
	const remaining = (left: number) => (zh() ? `剩余 ${left}%` : `${left}% left`);
	const detail =
		label ??
		(quota
			? [
					zh() ? "Limits 缓存数据" : "Cached by Limits",
					...quota.windows.map((w) => `${w.label} ${remaining(w.left)}`),
				].join(" · ")
			: zh()
				? multiple
					? "多个 Codex 账户，请在侧边栏分别查看"
					: "尚无 Codex 订阅用量。请检查 Limits 和订阅登录状态。"
				: "Check Limits and your Codex subscription.");
	return (
		<>
			<span data-tswy-account="" data-other={!gpt ? "" : undefined} ref={slot} hidden={!gpt && !summary}>
				{gpt && <GptMark />}
			</span>
			{(summary || gpt) && (
				<button
					type="button"
					disabled={!clickable || status === "pending"}
					aria-busy={status === "pending"}
					data-tswy-limits=""
					onClick={() => {
						refreshRing(document, ringSelector, provider);
					}}
					data-tswy-balance=""
					data-other={!gpt ? "" : undefined}
					data-tone={!quota ? "unknown" : quota.left <= 10 ? "danger" : quota.left <= 30 ? "warning" : "normal"}
					title={`Codex · ${detail}${clickable ? (zh() ? " · 点击刷新（需活跃会话）" : " · Refresh with an active session") : ""}`}
				>
					{gpt ? "" : "Codex "}
					{label ?? (quota ? remaining(quota.left) : "—")}
				</button>
			)}
		</>
	);
}

type SourceProps = { gpt: boolean; provider: string | undefined };
function Account(props: SourceProps) {
	const me = useMe();
	if (me?.kind !== "person" || !me.owner) return <LimitsAccount {...props} />;
	return <Source {...props} />;
}
function Source({ provider, gpt }: SourceProps) {
	const access = useHeld(LiveUsage, {}, ["provider"]);
	if (access.kind === "ready" && access.held.data.provider) {
		// A CLI login is not every GPT account. A second provider must not inherit this one's percentage.
		if (provider !== access.held.data.provider)
			return gpt ? (
				<span data-tswy-account="">
					<GptMark />
				</span>
			) : null;
		return <CliMeter key={provider} api={access.held.plain} />;
	}
	return <LimitsAccount gpt={gpt} provider={provider} />;
}
function CliMeter({ api }: { api: PlainAccess<typeof LiveUsage> }) {
	const { overlap } = useAction(api);
	const [sample, show] = useState<Usage>();
	const [busy, setBusy] = useState(false);
	const [now, clock] = useState(Date.now);
	const anchor = useRef<HTMLButtonElement>(null);
	const request = useRef<((manual: boolean) => void) | null>(null);
	useEffect(() => {
		const button = anchor.current;
		if (!button) return;
		let alive = true,
			loading = false;
		const visible = () => !document.hidden && button.getClientRects().length !== 0;
		const update = (manual = false) => {
			if (!alive || loading || !visible()) return;
			loading = true;
			clock(Date.now());
			setBusy(true);
			void overlap((ctx) => api.read({ manual }, ctx))
				.then((r) => {
					if (!alive) return;
					clock(Date.now());
					show(r.kind === "done" ? r.value : { state: "unavailable", windows: [], at: 0 });
				})
				.finally(() => {
					loading = false;
					if (alive) setBusy(false);
				});
		};
		const focus = () => update();
		request.current = update;
		// A change in the number of digits isn't a reason to request another sample.
		let shown = visible();
		const size = new ResizeObserver(() => {
			const next = visible();
			if (next && !shown) update();
			shown = next;
		});
		size.observe(button);
		document.addEventListener("visibilitychange", focus);
		window.addEventListener("focus", focus);
		const timer = window.setInterval(() => {
			if (visible()) {
				clock(Date.now());
				update();
			}
		}, 60_000);
		update();
		return () => {
			alive = false;
			request.current = null;
			clearInterval(timer);
			size.disconnect();
			document.removeEventListener("visibilitychange", focus);
			window.removeEventListener("focus", focus);
		};
	}, [api, overlap]);
	const cn = zh();
	const expired =
		sample?.state === "ok" && (now - sample.at > 120_000 || sample.windows.some((w) => w.reset && w.reset <= now));
	const windows = sample?.state === "ok" && !expired ? sample.windows : [];
	const left = windows.length ? Math.min(...windows.map((w) => w.left)) : undefined;
	const state =
		sample?.state === "mismatch"
			? cn
				? "账号不符"
				: "Account mismatch"
			: expired
				? cn
					? "已过期"
					: "Expired"
				: !sample
					? cn
						? "同步中"
						: "Syncing"
					: cn
						? "同步失败"
						: "Sync failed";
	const label = left === undefined ? state : cn ? `剩余 ${left}%` : `${left}% left`;
	const detail = windows.map((w) => {
		const unit =
			w.minutes % 1440 === 0
				? `${w.minutes / 1440}d`
				: w.minutes % 60 === 0
					? `${w.minutes / 60}h`
					: `${w.minutes}m`;
		return `${unit} · ${w.left}%${w.reset ? ` · ${cn ? "重置" : "Reset"} ${new Date(w.reset).toLocaleString()}` : ""}`;
	});
	const title = [
		"Codex CLI",
		...detail,
		windows.length && sample ? `${cn ? "更新于" : "Updated"} ${new Date(sample.at).toLocaleTimeString()}` : state,
		cn ? "点击刷新 · 最短间隔 12 秒" : "Click to refresh · 12s minimum",
	].join("\n");
	return (
		<>
			<span data-tswy-account="" data-live="" title={title}>
				{left !== undefined && (
					<svg
						data-tswy-track=""
						viewBox="0 0 24 24"
						aria-hidden="true"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.7"
					>
						<circle cx="12" cy="12" r="10.6" opacity="0.17" />
						<circle cx="12" cy="12" r="10.6" pathLength="100" strokeDasharray={`${100 - left} 100`} />
					</svg>
				)}
				<GptMark />
			</span>
			<button
				type="button"
				ref={anchor}
				data-tswy-balance=""
				data-tswy-cli-usage=""
				title={title}
				aria-label={`${label} · ${title}`}
				aria-busy={busy}
				data-tone={left === undefined ? "unknown" : left <= 10 ? "danger" : left <= 30 ? "warning" : "normal"}
				onClick={() => request.current?.(true)}
			>
				{label}
			</button>
		</>
	);
}
