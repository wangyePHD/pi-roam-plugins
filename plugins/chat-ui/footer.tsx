import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CHAT_SCOPE } from "./appearance.tsx";
import { quotaOf } from "./quota.ts";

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
			<Account gpt={gpt} />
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
function Account({ gpt }: { gpt: boolean }) {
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
						attributeFilter: ["aria-label"],
					});
				watched = foot;
			}
			const rings = document.querySelectorAll<HTMLElement>(ringSelector);
			const next = rings.length === 1 ? rings[0] : undefined;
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
	}, []);

	const quota = quotaOf(summary);
	const caption = zh() ? "剩余" : "left";
	const detail = quota
		? quota.windows.map((w) => `${w.label} ${caption} ${w.left}%`).join(" · ")
		: zh()
			? multiple
				? "多个 Codex 账户，请在侧边栏分别查看"
				: "尚无 Codex 订阅用量。请检查 Limits 和订阅登录状态。"
			: "Check Limits and your Codex subscription.";
	return (
		<>
			<span data-tswy-account="" data-other={!gpt ? "" : undefined} ref={slot} hidden={!gpt && !summary}>
				{gpt && <GptMark />}
			</span>
			{(summary || gpt) && (
				<span
					data-tswy-balance=""
					data-other={!gpt ? "" : undefined}
					data-tone={quota ? (quota.left <= 10 ? "danger" : quota.left <= 30 ? "warning" : "normal") : "unknown"}
					title={`Codex · ${detail}`}
				>
					{gpt ? "" : "Codex "}
					{zh() ? `${caption} ` : ""}
					{quota ? `${quota.left}%` : "—"}
					{zh() ? "" : ` ${caption}`}
				</span>
			)}
		</>
	);
}
