import { execFileSync } from "node:child_process";

// Only accept a credential-free loopback HTTP(S) proxy for local Codex calls.
// Never copy arbitrary parent variables (including API keys) to the worker.
const direct = [
	"localhost",
	"127.0.0.1",
	"::1",
	"[::1]",
	...[
		"modelscope.cn",
		"modelscope.com",
		"aliyuncs.com",
		"hf-mirror.com",
		"hf.co",
		"huggingface.co",
		"xethub.com",
		"tuna.tsinghua.edu.cn",
		"github.com",
		"githubusercontent.com",
		"githubassets.com",
		"github.io",
		"github-cloud.s3.amazonaws.com",
	].flatMap((h) => [h, `.${h}`]),
];
export function codexNetwork(model: string, parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	if (model && !model.startsWith("openai-codex/")) return {};
	const value = parent.https_proxy || parent.HTTPS_PROXY || parent.http_proxy || parent.HTTP_PROXY;
	if (!value) return {};
	let u: URL;
	try {
		u = new URL(value);
	} catch {
		return {};
	}
	if (
		!["http:", "https:"].includes(u.protocol) ||
		!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
		u.username ||
		u.password ||
		u.pathname !== "/" ||
		u.search ||
		u.hash
	)
		return {};
	const bypass = [
		...new Set([
			...direct,
			...(parent.no_proxy || parent.NO_PROXY || "")
				.split(",")
				.map((x) => x.trim())
				.filter((x) => x && /^[a-z0-9.*:[\]_-]+$/i.test(x)),
		]),
	].join(",");
	return { HTTPS_PROXY: u.origin, https_proxy: u.origin, NO_PROXY: bypass, no_proxy: bypass, NODE_USE_ENV_PROXY: "1" };
}

export function systemProxy(text: string): string | undefined {
	if (!/^\s*HTTPSEnable : 1\s*$/m.test(text)) return;
	const host = text.match(/^\s*HTTPSProxy : (127\.0\.0\.1|localhost|\[::1\])\s*$/m)?.[1];
	const port = Number(text.match(/^\s*HTTPSPort : (\d+)\s*$/m)?.[1]);
	if (host && port > 0 && port <= 65535) return `http://${host}:${port}`;
}
export function cliNetwork(model: string) {
	const env = process.env;
	if (
		process.platform === "darwin" &&
		(!model || model.startsWith("openai-codex/")) &&
		!(env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY)
	) {
		try {
			const proxy = systemProxy(
				execFileSync("/usr/sbin/scutil", ["--proxy"], {
					encoding: "utf8",
					timeout: 1200,
					env: {},
					stdio: ["ignore", "pipe", "ignore"],
				}),
			);
			if (proxy) return codexNetwork(model, { HTTPS_PROXY: proxy, NO_PROXY: env.no_proxy || env.NO_PROXY });
		} catch {
			/* System proxy settings are optional. */
		}
	}
	return codexNetwork(model, env);
}
