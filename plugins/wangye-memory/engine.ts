import { fit } from "./budget.ts";
import { extract, onlyLocal, unsafe } from "./extract.ts";
import { rank } from "./rank.ts";
import type { Command, Item, Mode, Result, Scope } from "./types.ts";
export type Place = { session: string; project: string | null; worker: boolean; deviceKey?: string };
type RecordRow = { anchor: string; current: Item; history: Item[] };
export type Vault = { rows: RecordRow[]; disabled: string[]; blocked: string[] };
export function empty(): Vault {
	return { rows: [], disabled: [], blocked: [] };
}
function canonical(s: string) {
	return s
		.normalize("NFKC")
		.trim()
		.replace(/\s+/g, " ")
		.replace(/[。！!]+$/u, "")
		.toLowerCase();
}
function key(p: Place, scope: Scope) {
	return scope === "global" ? "global" : scope === "project" ? p.project : p.session;
}
export function fingerprint(anchor: string, scope: Scope, text: string) {
	// Only suppress exact re-imports. No deleted plaintext is retained in the active vault.
	const s = JSON.stringify([scope, anchor, canonical(text)]);
	let a = 0,
		b = 7;
	for (let i = 0; i < s.length; i++) {
		a = Math.imul(a ^ s.charCodeAt(i), 16777619);
		b = Math.imul(b ^ s.charCodeAt(i), 31);
	}
	return `${a}/${b}`;
}
function valid(c: Command) {
	return (
		c &&
		typeof c === "object" &&
		(!("scope" in c) || ["global", "project", "session"].includes(c.scope ?? "")) &&
		["pinned", "archived", "enabled", "localOnly", "smart"].every(
			(k) => !(k in c) || typeof c[k as keyof Command] === "boolean",
		) &&
		(c.text === undefined || typeof c.text === "string")
	);
}
export function execute(
	db: Vault,
	p: Place,
	c: Command,
	ranked?: string[],
	trustedInsight = false,
	mode?: Mode,
): Result {
	const bucket = p.deviceKey ?? p.project ?? p.session;
	let enabled = !db.disabled.includes(bucket);
	const ok = (items: Item[] = []): Result => ({ items, enabled });
	const fail = (error: string): Result => ({ ...ok(), error });
	if (!valid(c)) return fail("参数无效");
	if (p.worker && !(trustedInsight && c.op === "insight")) {
		if (!enabled) return ok();
		if (!["list", "search", "recall", "capture"].includes(c.op) && !(c.op === "save" && c.scope === "session"))
			return fail("不允许此操作");
	}
	const visible = db.rows.filter((r) => r.anchor === key(p, r.current.scope));
	const pool = visible.map((r) => r.current).filter((i) => !c.scope || i.scope === c.scope);
	const text = c.text?.trim() ?? "";
	const relevant = (items: Item[]) => {
		if (!ranked) return rank(items, text.slice(0, 500));
		const index = new Map(items.map((i) => [i.id, i]));
		return ranked.flatMap((id) => index.get(id) ?? []);
	};
	const chosen = visible.find((r) => r.current.id === c.id);
	const blocked = (r: Item) => fingerprint(key(p, r.scope)!, r.scope, r.text);
	function suppress(i: Item) {
		db.blocked = [...db.blocked.slice(-4095), blocked(i)];
	}
	function add(scope: Scope, body: string, auto: boolean): Result {
		const anchor = key(p, scope);
		if (!anchor) return fail("当前会话不在项目中");
		if (!canonical(body) || body.length > 800 || unsafe(body)) return fail("内容为空、过长或存在敏感信息");
		const same = visible.find((r) => r.current.scope === scope && canonical(r.current.text) === canonical(body));
		if (same) return ok(auto ? [] : [same.current]);
		if (auto && db.blocked.includes(fingerprint(anchor, scope, body))) return ok();
		if (db.rows.length >= 3000) return fail("记忆库已满，请先清理");
		const item: Item = {
			id: crypto.randomUUID(),
			scope,
			text: body,
			source: p.session,
			updated: Date.now(),
			pinned: !auto && !!c.pinned,
			archived: false,
			revision: 1,
			...(c.localOnly || scope === "session" || onlyLocal(text) ? { localOnly: true } : {}),
		};
		const row = { current: item, anchor, history: [] };
		db.rows.push(row);
		visible.push(row);
		return ok([item]);
	}
	switch (c.op) {
		case "settings":
			if (c.enabled !== undefined) {
				enabled = c.enabled;
				db.disabled = db.disabled.filter((x) => x !== bucket);
				if (!enabled) db.disabled.push(bucket);
			}
			return ok();
		case "list":
			return ok(
				rank(
					pool.filter((i) => !p.worker || !i.archived),
					"",
				).slice(0, p.worker ? 40 : 3000),
			);
		case "search":
			return ok(relevant(pool.filter((i) => i.archived === (!p.worker && !!c.archived))).slice(0, 40));
		case "recall": {
			if (!enabled) return ok();
			const active = pool.filter((i) => !i.archived);
			const sorted = rank(active, "");
			const hits = relevant(active);
			// Empty explicit recalls and continuity requests may use recent state. Normal
			// unrelated prompts should not be padded with arbitrary older memories.
			const recent =
				!text ||
				/继续|上次|之前|进度|上一轮|项目现状|接着|此前|遗留|\b(?:resume|continue|last time|where we left off)\b/iu.test(
					text,
				);
			const order = new Set([
				...sorted.filter((i) => i.pinned).slice(0, 2),
				...hits.slice(0, 5),
				...sorted
					.filter((i) => i.scope === "global" && /回答|回复|交流|解释|replies|responses|answers/iu.test(i.text))
					.slice(0, 1),
				...(recent ? sorted : []),
			]);
			if (mode) return ok(fit([...order], mode));
			let budget = 800;
			const items: Item[] = [];
			for (const i of order) {
				if (i.text.length > budget) continue;
				items.push(i);
				budget -= i.text.length;
				if (items.length === 4) break;
			}
			return ok(items);
		}
		case "insight":
			return trustedInsight && enabled && p.project ? add("project", text, true) : fail("不允许此操作");
		case "capture": {
			if (!enabled || !text || text.length > 12000 || unsafe(text)) return ok();
			const items: Item[] = [];
			for (const i of extract(text).slice(0, 8))
				items.push(...add(!p.project && i.scope === "project" ? "session" : i.scope, i.text.trim(), true).items);
			return ok(items);
		}
		case "save":
			return add(c.scope ?? "session", text, false);
		case "history":
			return chosen ? ok([chosen.current, ...chosen.history]) : fail("记忆不存在");
		case "forget":
		case "update": {
			if (!chosen) return fail("记忆不存在");
			const old = chosen.current;
			if (old.revision !== c.revision) return fail("版本冲突，请刷新后重试");
			if (c.op === "forget") {
				suppress(old);
				for (const i of chosen.history) suppress(i);
				db.rows.splice(db.rows.indexOf(chosen), 1);
				return ok();
			}
			if (!old.localOnly && onlyLocal(text)) return fail("请新建仅本机记忆");
			if (c.text !== undefined && (!canonical(text) || text.length > 800 || unsafe(text)))
				return fail("内容为空、过长或存在敏感信息");
			if (c.localOnly !== undefined && c.localOnly !== !!old.localOnly) return fail("不能直接修改本地保留状态");
			if (c.scope && c.scope !== old.scope) return fail("不能直接更改记忆层级");
			if (
				text &&
				visible.some(
					(r) => r !== chosen && r.current.scope === old.scope && canonical(r.current.text) === canonical(text),
				)
			)
				return fail("已存在相同记忆");
			if (text && text !== old.text) suppress(old);
			chosen.history = [old, ...chosen.history.slice(0, 9)];
			chosen.current = {
				...old,
				text: text || old.text,
				updated: Date.now(),
				revision: old.revision + 1,
				pinned: c.pinned ?? old.pinned,
				archived: c.archived ?? old.archived,
			};
			return ok([chosen.current]);
		}
		default:
			return fail("未知操作");
	}
}
