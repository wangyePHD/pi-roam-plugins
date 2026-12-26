import assert from "node:assert/strict";
import { test } from "node:test";
import { codexNetwork, systemProxy } from "../network.ts";

test("Codex inherits only local HTTPS proxy and explicit direct routes", () => {
	const env = codexNetwork("openai-codex/gpt-6.3-astra", {
		HTTPS_PROXY: "http://127.0.0.1:7897",
		NO_PROXY: "test.local",
		ALL_PROXY: "socks5://localhost:1234",
		OPENAI_API_KEY: "not-real",
	});
	assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:7897");
	assert.equal(env.https_proxy, env.HTTPS_PROXY);
	assert.equal(env.NODE_USE_ENV_PROXY, "1");
	assert.equal(env.OPENAI_API_KEY, undefined);
	assert.equal(env.ALL_PROXY, undefined);
	assert.equal(env.HTTP_PROXY, undefined);
	for (const h of [
		"test.local",
		"modelscope.cn",
		".modelscope.cn",
		"hf-mirror.com",
		".hf.co",
		".tuna.tsinghua.edu.cn",
		"github.com",
		".githubusercontent.com",
	])
		assert.ok(env.NO_PROXY?.split(",").includes(h));
	assert.equal(env.no_proxy, env.NO_PROXY);
	assert.ok(!env.NO_PROXY?.includes("chatgpt.com"));
});
test("no fallback to external proxies, credentials or unrelated providers", () => {
	for (const value of [
		"bad",
		"socks5://localhost:7897",
		"http://user:pass@localhost:7897",
		"http://untrusted.example:7897",
		"",
	])
		assert.deepEqual(codexNetwork("openai-codex/x", { HTTPS_PROXY: value }), {});
	assert.deepEqual(codexNetwork("another/x", { HTTPS_PROXY: "http://localhost:7897" }), {});
});

test("macOS fallback accepts only enabled local proxies", () => {
	const fixture = "  HTTPSEnable : 1\n  HTTPSPort : 7897\n  HTTPSProxy : 127.0.0.1\n";
	assert.equal(systemProxy(fixture), "http://127.0.0.1:7897");
	assert.equal(systemProxy(fixture.replace("Enable : 1", "Enable : 0")), undefined);
	assert.equal(systemProxy(fixture.replace("127.0.0.1", "example.com")), undefined);
});
