import assert from "node:assert/strict";
import { it } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { avatarOf } from "../avatars.ts";
import { ModelLogo } from "../model-logo.tsx";

const session = { id: "fixed", title: "📁 Notes about Claude" };
function render(props: Omit<ComponentProps<typeof ModelLogo>, "id" | "title">) {
	const host = document.createElement("div");
	host.innerHTML = renderToStaticMarkup(<ModelLogo {...session} {...props} />);
	const span = host.firstElementChild;
	assert.ok(span instanceof HTMLElement);
	return span;
}
it("identifies routed models before provider and uses inline SVG only", () => {
	for (const [model, brand] of [
		["us.anthropic.claude-sonnet-4-5-v1:0", "claude"],
		["openrouter/google/GEMINI-2.5-pro", "gemini"],
		["deepseek-ai/DeepSeek-R1", "deepseek"],
		["gpt-5-codex", "openai"],
		["o3-mini", "openai"],
		["mistralai/devstral-small", "mistral"],
	]) {
		const logo = render({ model, provider: "openai" });
		assert.equal(logo.dataset.modelLogo, brand);
		assert.equal(logo.title, model);
		assert.ok(logo.querySelector("svg path"));
		assert.equal(logo.querySelector("img, image, use"), null);
	}
});
it("uses a display name or exact provider when model ids are opaque", () => {
	const name = "Claude Opus 4.6 (extended)";
	const logo = render({ model: "deployment-1", name, small: true });
	assert.equal(logo.dataset.modelLogo, "claude");
	assert.equal(logo.title, name);
	assert.equal(logo.getAttribute("aria-label"), name);
	assert.notEqual(logo.className, render({ name }).className);
	assert.equal(render({ provider: "openai-codex", model: "latest" }).dataset.modelLogo, "openai");
});
it("keeps the original session gradient and initial for absent or unknown models", () => {
	const avatar = avatarOf(session.id, session.title);
	for (const model of [undefined, "notclaude", "local/custom"]) {
		const logo = render({ model, provider: "openai-compatible" });
		assert.equal(logo.textContent, avatar.label);
		assert.ok(logo.getAttribute("style")?.includes(avatar.background));
		assert.equal(logo.querySelector("svg"), null);
		assert.equal(logo.title, model ?? "");
	}
});
