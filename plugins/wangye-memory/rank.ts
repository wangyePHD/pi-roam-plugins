import type { Item } from "./types.ts";

// Each row is one sparse semantic dimension. Terms can activate multiple dimensions.
const concepts = [
	"数据库 database databases db sql mysql postgres postgresql sqlite mongodb",
	"索引 index indexes indexing",
	"缓存 cache caches caching redis memcached",
	"过期 失效 到期 ttl expiry expiration expire",
	"超时 timeout timeouts",
	"性能 提速 加速 优化 performance speed optimization optimize",
	"延迟 卡顿 缓慢 latency slow lag",
	"报错 故障 错误 异常 失败 error errors exception failure failed",
	"修复 排查 调试 排错 fix debug debugging troubleshoot",
	"缺陷 漏洞 bug bugs defect",
	"测试 test tests testing pytest vitest jest",
	"部署 发布 上线 deploy deployment release rollout",
	"容器 container containers docker podman",
	"集群 kubernetes k8s cluster",
	"服务器 主机 server servers host",
	"连接 连接池 connection connect connections",
	"网络 networking network",
	"接口 api endpoint endpoints",
	"前端 frontend react vue svelte",
	"后端 backend",
	"界面 ui interface",
	"字体 font fonts typeface",
	"暗色 深色 黑暗 夜间 dark",
	"主题 配色 theme themes",
	"快捷键 热键 shortcut shortcuts hotkey hotkeys",
	"终端 命令行 terminal cli shell",
	"配置 设置 config configuration settings setup",
	"插件 扩展 plugin plugins extension extensions",
	"依赖 dependency dependencies",
	"代码 编程 code coding programming",
	"typescript ts",
	"javascript js",
	"仓库 代码库 repo repository",
	"分支 branch branches",
	"提交 commit commits",
	"文档 说明书 docs documentation readme",
	"日志 log logs logging",
	"备份 backup backups",
	"恢复 还原 restore recovery",
	"安全 security secure",
	"登录 登陆 认证 鉴权 login authentication auth signin",
	"权限 授权 permission permissions authorization access",
	"密码 口令 password passwords passphrase",
	"密钥 秘钥 key keys",
	"令牌 token tokens",
	"邮箱 邮件 email mail",
	"记忆 回忆 memory memories recall",
	"搜索 检索 查找 search retrieval lookup",
	"向量 嵌入 embedding embeddings vector vectors",
	"模型 model models llm",
	"本地 本机 local localhost",
	"离线 断网 offline",
	"中文 汉语 普通话 chinese mandarin",
	"英文 英语 english",
	"简洁 简短 精简 扼要 简明 concise short brief succinct",
	"详细 详尽 detailed verbose",
	"回答 答复 回复 answer answers reply responses response",
	"会议 开会 例会 meeting meetings",
	"日程 日历 行程 schedule calendar agenda",
	"截止 到期 deadline deadlines due",
	"地址 住址 address",
	"电话 手机号 phone telephone",
	"饮食 食物 美食 food diet cuisine",
	"咖啡 拿铁 美式咖啡 coffee latte espresso",
	"过敏 allergy allergies allergic",
	"旅行 旅游 travel trip vacation",
	"汽车 轿车 car cars automobile",
].map((row) => row.split(" "));

const stop = new Set(
	"a an the for of on in to with is are was do does how what where when why can i we you my our your me please find show tell about and or it use using prefer like".split(
		" ",
	),
);
const han = /\p{Script=Han}/u;

const dictionary = new Map<string, number[]>();
for (const [i, row] of concepts.entries())
	for (const term of row) {
		const ids = dictionary.get(term) ?? [];
		ids.push(i);
		dictionary.set(term, ids);
	}
const chinese = [...dictionary].filter(([t]) => han.test(t));
function features(text: string) {
	const normalized = text.normalize("NFKC").toLowerCase();
	const terms = new Map<string, number>();
	const vector = new Set<number>();
	let length = 0,
		words = 0;
	function add(t: string) {
		terms.set(t, (terms.get(t) ?? 0) + 1);
		length++;
	}
	for (const [part] of normalized.matchAll(/\p{Script=Han}+|c(?:\+\+|#)|[[\p{L}\p{N}]--\p{Script=Han}]+/gv)) {
		if (!han.test(part)) {
			if (!stop.has(part)) {
				if (!terms.has(part)) words++;
				add(part);
				for (const id of dictionary.get(part) ?? []) vector.add(id);
			}
			continue;
		}
		for (const phrase of part.split(
			/我喜欢|我偏好|我希望|请帮我|是什么|有哪些|如何|怎么|什么|我的|使用|的|了|吗|呢/u,
		)) {
			const chars = Array.from(phrase);
			for (let i = 1; i < chars.length; i++) add(chars[i - 1] + chars[i]);
		}
	}
	if (han.test(normalized))
		for (const [term, ids] of chinese) if (normalized.includes(term)) for (const id of ids) vector.add(id);
	return { text, normalized, terms, vector, length, words };
}
type Doc = ReturnType<typeof features>;
type Index = { docs: Doc[]; postings: Map<string | number, Set<number>>; length: number; cost: number };
// Bounded LRU of text features only. No Item, identity, metadata or query results.
// Every position must match before reuse; postings are local to one candidate list.
const cache: Index[] = [];
const budget = 2_000_000;
function update(index: Index, i: number, d: Doc, insert: boolean) {
	const sign = insert ? 1 : -1;
	index.length += sign * d.length;
	index.cost += sign * (64 + d.text.length + d.normalized.length + 12 * (d.terms.size + d.vector.size));
	for (const term of [...d.terms.keys(), ...d.vector]) {
		const rows = index.postings.get(term);
		if (insert) {
			if (rows) rows.add(i);
			else index.postings.set(term, new Set([i]));
		} else if (rows) {
			rows.delete(i);
			if (!rows.size) index.postings.delete(term);
		}
	}
}
function prepare(items: Item[], deadline: number): Index | undefined {
	let best: Index | undefined;
	let distance = Infinity;
	for (const candidate of cache) {
		const docs = candidate.docs;
		let changes = Math.abs(docs.length - items.length);
		for (let i = 0; i < Math.min(docs.length, items.length) && changes < distance; i++)
			if (docs[i].text !== items[i].text) changes++;
		if (changes < distance) {
			distance = changes;
			best = candidate;
		}
		if (!changes) break;
	}
	const reuse = best && distance <= Math.max(1, items.length / 4) ? best : undefined;
	if (reuse) cache.splice(cache.indexOf(reuse), 1);
	if (reuse && !distance) {
		cache.unshift(reuse);
		return reuse;
	}
	const index: Index = reuse ?? { docs: [], postings: new Map(), length: 0, cost: 0 };
	const { docs } = index;
	// Reuse tokenization across reorderings, insertions and filtered views.
	const known = best && distance > 1 ? new Map(best.docs.map((d) => [d.text, d])) : undefined;
	for (let i = 0; i < Math.max(items.length, docs.length); i++) {
		if ((i & 31) === 0 && Date.now() >= deadline) return;
		const prev = docs[i],
			item = items[i];
		if (prev && prev.text === item?.text) continue;
		if (prev) update(index, i, prev, false);
		if (item) {
			const d = known?.get(item.text) ?? features(item.text);
			docs[i] = d;
			update(index, i, d, true);
		}
	}
	docs.length = items.length;
	if (index.cost <= budget && items.length <= 3000) {
		cache.unshift(index);
		let total = 0;
		for (let i = 0; i < cache.length; i++) {
			total += cache[i].cost;
			if (i >= 4 || total > budget) {
				cache.length = i;
				break;
			}
		}
	}
	return index;
}
function newest(a: Item, b: Item) {
	return Number(b.pinned) - Number(a.pinned) || b.updated - a.updated;
}
export function rank(
	items: Item[],
	query: string,
	factor?: (i: Item) => number,
	deadline = Infinity,
	scores?: Map<Item, number>,
): Item[] {
	if (!query.trim()) return [...items].sort(newest);
	const q = features(query.trim());
	const single = /^\p{Script=Han}$/u.test(q.normalized);
	if (!items.length || (!single && !q.terms.size && !q.vector.size)) return [];
	// Oversized bodies can produce millions of distinct bigrams. Only auto recall
	// shortlists them. Explicit searches score chunks and never discard chunks.
	if (items.reduce((n, i) => n + i.text.length, 0) > 165000) {
		if (!Number.isFinite(deadline)) {
			const hits = [];
			const weights = new Map<Item, number>();
			for (let n = 0; n < items.length; n += 160)
				hits.push(...rank(items.slice(n, n + 160), query, factor, Infinity, weights));
			return hits.sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0) || newest(a, b));
		}
		const probes = [...q.terms.keys()].sort((a, b) => b.length - a.length).slice(0, 6);
		if (!probes.length) probes.push(q.normalized);
		const found = [];
		let n = 0;
		for (const item of items) {
			if ((++n & 31) === 0 && Date.now() >= deadline) return [];
			const text = item.text.normalize("NFKC").toLowerCase();
			const score =
				Number(text.includes(q.normalized)) * 10 + probes.reduce((s, t) => s + Number(text.includes(t)), 0);
			if (score) found.push({ score, item });
		}
		items = found
			.sort((a, b) => b.score - a.score || newest(a.item, b.item))
			.slice(0, 48)
			.map((h) => h.item);
		if (!items.length) return [];
	}
	const index = prepare(items, deadline);
	if (!index) return [];
	const { docs, postings, length } = index;
	const avg = length / items.length || 1;
	const candidates = new Set<number>();
	const weights = new Map<string, number>();
	for (const t of [...q.terms.keys(), ...q.vector]) {
		const rows = postings.get(t);
		if (!rows) continue;
		if (typeof t === "string") weights.set(t, Math.log1p((items.length - rows.size + 0.5) / (rows.size + 0.5)));
		for (const i of rows) candidates.add(i);
	}
	// A single Han character has no bigram. Phrase splitting can also span a stop boundary.
	if (single || (!q.words && q.terms.size))
		for (let i = 0; i < docs.length; i++)
			if (!candidates.has(i) && docs[i].normalized.includes(q.normalized)) candidates.add(i);
	const now = Date.now();
	const hits: { i: number; score: number; related: boolean }[] = [];
	const anchors = new Map<string, number>();
	let visited = 0;
	for (const i of candidates) {
		if ((++visited & 31) === 0 && Date.now() >= deadline) return [];
		const d = docs[i],
			item = items[i];
		let shared = 0,
			words = 0,
			grams = 0,
			bm25 = 0;
		for (const id of q.vector) if (d.vector.has(id)) shared++;
		const k = 1.2 * (0.25 + (0.75 * d.length) / avg);
		for (const [t, idf] of weights) {
			const tf = d.terms.get(t);
			if (!tf) continue;
			if (han.test(t)) grams++;
			else words++;
			bm25 += (idf * tf * 2.2) / (tf + k);
		}
		const exact = (single || q.terms.size > 0) && words === q.words && d.normalized.includes(q.normalized);
		if (!exact && !shared && !words && grams < (q.terms.size - q.words > 3 ? 2 : 1)) continue;
		const cosine = shared / Math.sqrt(q.vector.size * d.vector.size || 1);
		const coverage = (words + grams) / (q.terms.size || 1);
		const relevance = Number(exact) + coverage + cosine + (0.45 * bm25) / Math.sqrt(q.terms.size || 1);
		const freshness = 1 / (1 + Math.max(0, now - item.updated) / (30 * 86400000));
		const hit = {
			i,
			score: (factor?.(item) ?? 1) * relevance * (1 + 0.08 * Number(item.pinned) + 0.04 * freshness),
			related: false,
		};
		for (const t of d.terms.keys()) {
			if (q.terms.has(t)) continue;
			const first = anchors.get(t);
			if (first === undefined) anchors.set(t, hits.length);
			else {
				hits[first].related = true;
				hit.related = true;
			}
		}
		hits.push(hit);
	}
	for (const h of hits) {
		if (h.related) h.score *= 1.05;
		scores?.set(items[h.i], h.score);
	}
	return hits.sort((a, b) => b.score - a.score || newest(items[a.i], items[b.i]) || a.i - b.i).map((h) => items[h.i]);
}
