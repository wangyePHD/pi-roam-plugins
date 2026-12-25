import { collect, type FacetSelf, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, TitleIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { setAppearancePreview } from "./appearance.tsx";
import {
	appearanceLimits,
	appearancePreference,
	type ChatAppearance,
	defaultAppearance,
	p,
	type WidthMode,
} from "./plugin.ts";
import styles from "./settings.module.css";

export const settingsMessages = p.messages(
	{
		en: {
			title: "Chat appearance",
			intro: "Personal reading preferences for the main conversation. Colours, fonts and syntax highlighting continue to follow your current theme.",
			width: "Conversation width",
			standard: "Standard",
			wide: "Wide",
			full: "Full",
			standardHint: "840 px reading width",
			wideHint: "1080 px for dense material",
			fullHint: "Use all available pane width",
			fontSize: "Body size",
			lineHeight: "Line height",
			messageGap: "Message spacing",
			bubbleWidth: "User bubble width",
			tools: "Compact tool activity",
			toolsHint:
				"Use denser native activity and thought rows. Steps, failures and confirmation requests remain available.",
			reset: "Restore defaults",
			saving: "Saving to your account…",
			saved: "Saved to your account",
			saveFailed: "Could not save. Restored the last saved appearance.",
			footer: "Preview updates immediately. Changes are saved to your Pi account and affect only the main chat.",
			px: "px",
		},
		"zh-Hans": {
			title: "对话外观",
			intro: "只调整主对话的个人阅读体验。配色、字体和代码高亮始终跟随当前主题，不在这里单独保存。",
			width: "对话内容宽度",
			standard: "标准",
			wide: "宽屏",
			full: "全宽",
			standardHint: "840 px 舒适阅读宽度",
			wideHint: "1080 px 适合代码与表格",
			fullHint: "充分使用当前面板宽度",
			fontSize: "正文字号",
			lineHeight: "正文行高",
			messageGap: "消息间距",
			bubbleWidth: "用户气泡宽度",
			tools: "紧凑工具调用",
			toolsHint: "更紧凑地显示原生工具活动与思考行。步骤详情、失败和确认请求仍然完整保留。",
			reset: "恢复默认设置",
			saving: "正在保存到你的账户…",
			saved: "已保存到你的账户",
			saveFailed: "保存失败，已恢复到上一次成功保存的外观。",
			footer: "预览立即生效。设置保存在你的 Pi 账户中，只影响主对话区域。",
			px: "px",
		},
		"zh-Hant": {
			title: "對話外觀",
			intro: "只調整主對話的個人閱讀體驗。配色、字型與程式碼高亮始終跟隨目前主題，不在這裡另外儲存。",
			width: "對話內容寬度",
			standard: "標準",
			wide: "寬螢幕",
			full: "全寬",
			standardHint: "840 px 舒適閱讀寬度",
			wideHint: "1080 px 適合程式碼與表格",
			fullHint: "充分利用目前面板寬度",
			fontSize: "正文大小",
			lineHeight: "正文行高",
			messageGap: "訊息間距",
			bubbleWidth: "使用者氣泡寬度",
			tools: "精簡工具呼叫",
			toolsHint: "更精簡地顯示原生工具活動與思考列。步驟詳情、失敗和確認要求仍然完整保留。",
			reset: "恢復預設設定",
			saving: "正在儲存到你的帳戶…",
			saved: "已儲存到你的帳戶",
			saveFailed: "儲存失敗，已還原為上一次成功儲存的外觀。",
			footer: "預覽立即生效。設定儲存在你的 Pi 帳戶中，只影響主對話區域。",
			px: "px",
		},
	},
	"settings",
);

type RangeKey = "fontSize" | "lineHeight" | "messageGap" | "bubbleWidth";
const RANGES: readonly { key: RangeKey; percent: (v: number) => number }[] = [
	{
		key: "fontSize",
		percent: (v) =>
			(v - appearanceLimits.fontSize.min) / (appearanceLimits.fontSize.max - appearanceLimits.fontSize.min),
	},
	{
		key: "lineHeight",
		percent: (v) =>
			(v - appearanceLimits.lineHeight.min) / (appearanceLimits.lineHeight.max - appearanceLimits.lineHeight.min),
	},
	{
		key: "messageGap",
		percent: (v) =>
			(v - appearanceLimits.messageGap.min) / (appearanceLimits.messageGap.max - appearanceLimits.messageGap.min),
	},
	{
		key: "bubbleWidth",
		percent: (v) =>
			(v - appearanceLimits.bubbleWidth.min) / (appearanceLimits.bubbleWidth.max - appearanceLimits.bubbleWidth.min),
	},
];
const WIDTHS: readonly WidthMode[] = ["standard", "wide", "full"];
const same = (a: ChatAppearance, b: ChatAppearance) => JSON.stringify(a) === JSON.stringify(b);

/** The personal "Chat appearance" section under Your preferences. */
export function ChatAppearanceSettings() {
	const { t } = useMessages(settingsMessages);
	const [saved, setSaved] = usePreference(appearancePreference);
	const [draft, setDraft] = useState(saved);
	const latest = useRef(saved);
	const savedRef = useRef(saved);
	const dirty = useRef(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const queue = useRef(Promise.resolve());
	const action = useAction();

	useEffect(() => {
		savedRef.current = saved;
		if (!dirty.current) {
			latest.current = saved;
			setDraft(saved);
		} else if (same(saved, latest.current)) {
			dirty.current = false;
			setDraft(saved);
		}
	}, [saved]);
	useEffect(() => {
		return () => {
			if (timer.current !== undefined) clearTimeout(timer.current);
		};
	}, []);

	function persist(target: ChatAppearance) {
		queue.current = queue.current.then(async () => {
			const result = await action.overlap((ctx) => setSaved(target, ctx));
			if (result.kind === "done") {
				if (same(latest.current, target)) dirty.current = false;
			} else if (result.kind === "failed" && same(latest.current, target)) {
				dirty.current = false;
				latest.current = savedRef.current;
				setDraft(savedRef.current);
			}
		});
	}
	function change(next: ChatAppearance, immediate = false) {
		latest.current = next;
		dirty.current = true;
		setDraft(next);
		if (timer.current !== undefined) clearTimeout(timer.current);
		if (immediate) {
			timer.current = undefined;
			persist(next);
		} else timer.current = setTimeout(() => persist(latest.current), 170);
	}
	function patch(next: Partial<ChatAppearance>, immediate = false) {
		change({ ...latest.current, ...next }, immediate);
	}
	function reset() {
		change(defaultAppearance, true);
	}

	useLayoutEffect(() => {
		setAppearancePreview(draft);
		return () => setAppearancePreview(undefined);
	}, [draft]);

	const state = action.pending || dirty.current ? "saving" : "saved";
	return (
		<div className={styles.settings} data-chat-settings="">
			<p className={styles.intro}>{t("intro")}</p>
			<fieldset className={styles.group}>
				<legend className={styles.legend}>{t("width")}</legend>
				<div className={styles.widths} role="radiogroup" aria-label={t("width")}>
					{WIDTHS.map((width) => (
						<label
							key={width}
							className={styles.widthOption}
							data-chat-width-option={width}
							data-selected={draft.width === width}
						>
							<input
								className={styles.radio}
								type="radio"
								name="tswy-chat-width"
								value={width}
								checked={draft.width === width}
								onChange={() => patch({ width }, true)}
							/>
							<span className={styles.mini} aria-hidden="true" data-width={width}>
								<i />
								<i />
								<i />
							</span>
							<span className={styles.widthName}>{t(width)}</span>
							<small className={styles.widthHint}>{t(`${width}Hint`)}</small>
						</label>
					))}
				</div>
			</fieldset>
			<div className={styles.ranges}>
				{RANGES.map(({ key, percent }) => {
					const limit = appearanceLimits[key];
					const value = draft[key];
					const suffix = key === "bubbleWidth" ? "%" : key === "lineHeight" ? "" : ` ${t("px")}`;
					const style = { "--chat-fill": `${Math.round(percent(value) * 100)}%` } as CSSProperties;
					return (
						<label className={styles.range} key={key}>
							<span className={styles.settingHead}>
								<span>{t(key)}</span>
								<output className={styles.value}>
									{key === "lineHeight" ? value.toFixed(2) : value}
									{suffix}
								</output>
							</span>
							<input
								className={styles.slider}
								type="range"
								min={limit.min}
								max={limit.max}
								step={limit.step}
								value={value}
								style={style}
								data-chat-setting={key}
								aria-label={t(key)}
								onChange={(event) => patch({ [key]: Number(event.currentTarget.value) })}
								onPointerUp={() => persist(latest.current)}
								onKeyUp={() => persist(latest.current)}
								onBlur={() => persist(latest.current)}
							/>
						</label>
					);
				})}
			</div>
			<button
				type="button"
				role="switch"
				aria-checked={draft.compactTools}
				className={styles.switchRow}
				data-chat-compact-toggle=""
				onClick={() => patch({ compactTools: !latest.current.compactTools }, true)}
			>
				<span className={styles.switchText}>
					<strong>{t("tools")}</strong>
					<small>{t("toolsHint")}</small>
				</span>
				<span className={styles.switch} aria-hidden="true">
					<i />
				</span>
			</button>
			<div className={styles.footer}>
				<button type="button" className={styles.reset} data-chat-reset="" onClick={reset}>
					{t("reset")}
				</button>
				<span className={styles.status} data-chat-save-state={state} aria-live="polite">
					{state === "saving" ? t("saving") : t("saved")}
				</span>
			</div>
			{action.error ? <ErrorLine text={t("saveFailed")} /> : null}
			<p className={styles.note}>{t("footer")}</p>
		</div>
	);
}

export function settings(self: FacetSelf) {
	collect(self, Translations, settingsMessages.translations);
	preferenceSection(self, {
		name: "tswy-chat-ui",
		title: settingsMessages.message("title"),
		icon: TitleIcon,
		component: ChatAppearanceSettings,
	});
}
