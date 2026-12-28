import { collect, type FacetSelf, Translations } from "@earendil-works/pi-roam/v1";
import { ForumIcon, plugin, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { defaults, Limits, p } from "./plugin.ts";

const strings = p.messages({
	en: {
		budgetTitle: "Side Chat",
		contextBudget: "Main chat snapshot",
		historyBudget: "Side chat history",
		outputBudget: "Maximum reply",
		budgetNote:
			"Token budgets on this device. Input sizes are estimates. Each question syncs messages and progress within this budget. Model usage is billed separately by your provider.",
	},
	"zh-Hans": {
		budgetTitle: "旁路对话",
		contextBudget: "主会话快照",
		historyBudget: "旁路对话历史",
		outputBudget: "单次回复上限",
		budgetNote:
			"此设备上的 Token 预算。输入长度为估算值，每次提问时按预算同步主会话消息与进度。模型调用由供应商正常计费。",
	},
	"zh-Hant": {
		budgetTitle: "旁路對話",
		contextBudget: "主對話快照",
		historyBudget: "旁路對話記錄",
		outputBudget: "單次回覆上限",
		budgetNote: "此裝置上的 Token 預算。輸入長度為估算值，每次提問時同步主對話與進度。模型呼叫由供應商正常計費。",
	},
});
const budgets = plugin("tswy.side-chat").pageSlot<Limits>("budgets", {
	initial: defaults,
	stored: { version: 1, schema: Limits },
});
export function useLimits() {
	return usePageSlot(budgets, "personal")[0];
}
function BudgetSettings() {
	const { t } = useMessages(strings);
	const [values, set] = usePageSlot(budgets, "personal");
	return (
		<div style={{ display: "grid", gap: 18, padding: "12px 0" }}>
			{(["context", "history", "output"] as const).map((k) => (
				<label key={k} style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
					{t(`${k}Budget`)}
					<select
						style={{
							font: "inherit",
							color: "inherit",
							background: "transparent",
							borderRadius: 8,
							padding: "5px 9px",
							border: "1px solid var(--semantic-color-border-secondary,#8886)",
						}}
						value={values[k]}
						onChange={(e) => set({ ...values, [k]: Number(e.target.value) })}
					>
						{[defaults[k] / 4, defaults[k] / 2, defaults[k], defaults[k] * 2].map((n) => (
							<option key={n} value={n}>
								{n.toLocaleString()}
							</option>
						))}
					</select>
				</label>
			))}
			<div style={{ color: "var(--semantic-color-text-secondary)", lineHeight: 1.6, fontSize: "0.9em" }}>
				{t("budgetNote")}
			</div>
		</div>
	);
}
export function settings(self: FacetSelf) {
	collect(self, Translations, strings.translations);
	preferenceSection(self, {
		name: "tswy-side-chat",
		title: strings.message("budgetTitle"),
		icon: ForumIcon,
		component: BudgetSettings,
	});
}
