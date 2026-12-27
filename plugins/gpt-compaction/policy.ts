// Pi Durable compares estimated tokens with strict >, not >=.
export const target = 240_000;
const reserveTokens = 16_384;
export type CatalogRow = { model: string; contextWindow: number };
export function rules(provider: string, models: readonly CatalogRow[]) {
    const entries: Record<string, { enabled: false } | { enabled: true; reserveTokens: number; backgroundTokens: number }> = {};
    for (const { model, contextWindow } of models) {
        if (!/(?:^|[/:])gpt(?:[-_.:]|\d|$)/i.test(model)) continue;
        // Disabling the native automatic policy also prevents automatic overflow retries.
        // A manual /compact remains available, using Pi's normal summary settings.
        if (/(?:^|[/:])gpt-6\.3-astra(?:$|[:@])/i.test(model)) {
            entries[`${provider}/${model}`] = { enabled: false };
            continue;
        }
        // Keep native early safety thresholds for windows too small to reach 240K safely.
        if (!Number.isSafeInteger(contextWindow) || contextWindow - reserveTokens < target) continue;
        entries[`${provider}/${model}`] = {
            enabled: true, reserveTokens,
            backgroundTokens: contextWindow - reserveTokens - (target - 1),
        };
    }
    return entries;
}
