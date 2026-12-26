import type { Item } from "../types.ts";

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

function features(text: string) {
	const normalized = text.normalize("NFKC").toLowerCase();
	const words = new Set<string>();
	const grams = new Set<string>();
	for (const [part] of normalized.matchAll(/\p{Script=Han}+|c(?:\+\+|#)|[[\p{L}\p{N}]--\p{Script=Han}]+/gv)) {
		if (!han.test(part)) {
			if (!stop.has(part)) words.add(part);
			continue;
		}
		for (const phrase of part.split(
			/我喜欢|我偏好|我希望|请帮我|是什么|有哪些|如何|怎么|什么|我的|使用|的|了|吗|呢/u,
		)) {
			const chars = Array.from(phrase);
			for (let i = 1; i < chars.length; i++) grams.add(chars[i - 1] + chars[i]);
		}
	}
	const vector = new Set<number>();
	concepts.forEach((terms, i) => {
		if (terms.some((t) => (han.test(t) ? normalized.includes(t) : words.has(t)))) vector.add(i);
	});
	return { words, grams, vector, normalized };
}

function overlap<T>(a: Set<T>, b: Set<T>) {
	let count = 0;
	for (const term of a) if (b.has(term)) count++;
	return count;
}

function newest(a: Item, b: Item) {
	return Number(b.pinned) - Number(a.pinned) || b.updated - a.updated;
}

function baseline(items: Item[], query: string): Item[] {
	if (!query.trim()) return [...items].sort(newest);
	const q = features(query.trim());
	const now = Date.now();
	const hits = items.flatMap((item) => {
		const d = features(item.text);
		const shared = overlap(q.vector, d.vector);
		const cosine = shared / Math.sqrt(q.vector.size * d.vector.size || 1);
		const words = overlap(q.words, d.words);
		const grams = overlap(q.grams, d.grams);
		const exact =
			(q.words.size + q.grams.size > 0 || /^\p{Script=Han}$/u.test(q.normalized)) &&
			d.normalized.includes(q.normalized) &&
			words === q.words.size;
		if (!exact && !shared && !words && grams < (q.grams.size > 3 ? 2 : 1)) return [];
		const coverage = (words + grams) / (q.words.size + q.grams.size || 1);
		const relevance = Number(exact) + coverage + cosine;
		const freshness = 1 / (1 + Math.max(0, now - item.updated) / (30 * 86400000));
		// Related hits reinforce each other via shared non-query anchors, never admitting unrelated rows.
		const anchors = [...d.words, ...d.grams].filter((key) => !q.words.has(key) && !q.grams.has(key));
		return [{ item, anchors, score: relevance * (1 + 0.08 * Number(item.pinned) + 0.04 * freshness) }];
	});
	const counts = new Map<string, number>();
	for (const { anchors } of hits) {
		for (const key of anchors) counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	for (const hit of hits) {
		const related = hit.anchors.some((key) => (counts.get(key) ?? 0) > 1);
		if (related) hit.score *= 1.05;
	}
	return hits.sort((a, b) => b.score - a.score || newest(a.item, b.item)).map(({ item }) => item);
}

// Frozen 3.4 baseline above. Run: node test/bench.ts. Synthetic rows only.
import { rank } from "../rank.ts";

const queries = [
	"redis ttl",
	"数据库索引",
	"project17",
	"中文简洁回复",
	"ticket44",
	"dark theme",
	"missingxyz",
	"部署",
	"project",
	"cache",
];
function data(n: number) {
	const topics = [
		"Redis TTL 缓存失效",
		"数据库索引 SQL",
		"请用中文简洁回复",
		"dark theme frontend",
		"容器部署 docker",
	];
	return Array.from(
		{ length: n },
		(_, i): Item => ({
			id: String(i),
			scope: "session",
			source: "bench",
			archived: false,
			revision: 1,
			text: `project project${i % 53} ticket${i} ${topics[i % topics.length]} note${i % 17}`,
			updated: i,
			pinned: i % 37 === 0,
		}),
	);
}
function stats(times: number[]) {
	times.sort((a, b) => a - b);
	return [0.5, 0.95].map((p) => times[Math.ceil(times.length * p) - 1].toFixed(3)).join("/");
}
async function run(fn: typeof rank, items: Item[], rounds: number) {
	let checksum = 0;
	function call(i: number) {
		const start = performance.now();
		checksum += fn(items.slice(), queries[i % queries.length]).length;
		return performance.now() - start;
	}
	const cold = call(0);
	for (let i = 0; i < 5; i++) call(i);
	const hot = Array.from({ length: rounds }, (_, i) => call(i));
	const batches = [];
	// Four arrivals in one event-loop turn, not parallel CPU execution.
	for (let i = 0; i < rounds / 4; i++) {
		const start = performance.now();
		await Promise.all(Array.from({ length: 4 }, (_, j) => Promise.resolve().then(() => call(i * 4 + j))));
		batches.push(performance.now() - start);
	}
	console.log(items.length, fn.name, cold.toFixed(3), stats(hot), stats(batches), checksum);
}
console.log("N engine first_ms hot_p50/p95_ms burst4_total_p50/p95_ms hits");
for (const n of [100, 500, 1000, 3000]) {
	const items = data(n);
	await run(baseline, items, 40);
	await run(rank, items, 40);
}
