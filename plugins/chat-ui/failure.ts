// Only summarize structured provider errors. Keep the original text available verbatim.
export function failureSummary(raw: string, zh: boolean) {
	const match = /^\s*(?:HTTP\s+)?([45]\d\d)\s*:?\s*(\{[\s\S]*\})\s*$/.exec(raw);
	if (!match) return;
	type ProviderError = { message?: unknown; code?: unknown; type?: unknown };
	let body: ProviderError & { error?: ProviderError };
	try {
		body = JSON.parse(match[2]!);
	} catch {
		return;
	}
	const error = body.error ?? body;
	if (typeof error.message !== "string") return;
	const status = match[1];
	const balance =
		error.code === "insufficient_balance_error" ||
		error.type === "insufficient_balance_error" ||
		/^insufficient balance\b/i.test(error.message);
	if (balance) return zh ? "余额不足，请充值或切换模型服务商" : "Insufficient balance. Top up or switch providers.";
	if (status === "429") return zh ? "请求受限，请稍后重试" : "Rate limited. Try again later.";
	if (status === "401") return zh ? "认证失败，请检查登录状态或 API 密钥" : "Check your sign-in or API key.";
	const message = error.message.replace(/\s*\(request_id:[^)]*\)/gi, "").trim();
	return message && message.length <= 90 && !/[{}]/.test(message)
		? message
		: `${zh ? "模型请求失败" : "Model request failed"} · HTTP ${status}`;
}
