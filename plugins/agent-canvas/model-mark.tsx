import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import styles from "./model-mark.module.css";

// Locally drawn model marks: no remote assets, no copied third-party artwork, no document-wide SVG ids. Every path
// draws in currentColor, so the mark follows the theme wherever it stands.
const marks = {
	claude: [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle, i) => (
		<path
			key={angle}
			transform={`rotate(${angle} 12 12)`}
			d={i % 2 ? "M10.7 13 11 3.2 13 3.6 13 13Z" : "M10.4 13 10 1.8 12 1.4 13.6 13Z"}
		/>
	)),
	openai: [0, 60, 120, 180, 240, 300].map((angle) => (
		<path
			key={angle}
			transform={`rotate(${angle} 12 12)`}
			d="M9.5 13.45V7A4.8 4.8 0 0 1 19.1 7"
			stroke="currentColor"
			strokeWidth="1.7"
			fill="none"
		/>
	)),
	gemini: (
		<path d="M12 0Q13.5 10.5 24 12Q13.5 13.5 12 24Q10.5 13.5 0 12Q10.5 10.5 12 0ZM0 12Q10.5 10.5 12 0Q12 10 0 12ZM12 24Q10.5 13.5 0 12Q11 13 15 17Q12.7 19.5 12 24Z" />
	),
	deepseek: (
		<path
			fillRule="evenodd"
			d="M1 13C3 6 9 5 14 10L18 14Q20 12 18 9Q15 7 16 4Q19 4 20 7Q21 5 24 5Q24 9 21 10C21 22 7 24 1 13ZM3 13Q9 20 15 17C10 16 10 9 3 13ZM7 10a1 1 0 1 0 2 0a1 1 0 1 0-2 0"
		/>
	),
	mistral: <path d="M2 3h4v4h4v4h4V7h4V3h4v18h-4V11h-4v4h-4v-4H6v10H2Z" />,
	minimax: (
		<path d="M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 0 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 1 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997" />
	),
};

type Brand = keyof typeof marks;

function family(value: string): Brand | undefined {
	const tokens = value.toLowerCase().split(/[^a-z0-9]+/);
	for (const token of tokens.toReversed()) {
		if (/^(claude|opus|sonnet|haiku)\d*$/.test(token)) return "claude";
		if (/^(gpt(?:\d+[a-z]?)?|chatgpt|codex|o[134])$/.test(token)) return "openai";
		if (/^gemini\d*$/.test(token)) return "gemini";
		if (token === "deepseek") return "deepseek";
		if (/^(mistral|mixtral|codestral|devstral)$/.test(token)) return "mistral";
		if (/^minimax/.test(token)) return "minimax";
	}
	return undefined;
}

function vendor(provider: string): Brand | undefined {
	switch (provider.trim().toLowerCase()) {
		case "anthropic":
			return "claude";
		case "openai":
		case "azure-openai":
		case "azure-openai-responses":
		case "openai-codex":
			return "openai";
		case "google":
		case "google-vertex":
		case "google-gemini-cli":
			return "gemini";
		case "deepseek":
			return "deepseek";
		case "mistral":
			return "mistral";
		case "minimax":
		case "minimax-code":
		case "minimax-ai":
			return "minimax";
		default:
			return undefined;
	}
}

function initial(model: ModelChoice | null | undefined): string {
	const source = model?.model?.trim() || model?.provider?.trim() || "";
	const match = source.match(/[\p{L}\p{N}]/u);
	return match?.[0]?.toUpperCase() ?? "·";
}

export function ModelMark({
	model,
	label,
	size = "normal",
}: {
	readonly model: ModelChoice | null | undefined;
	/** The model's words, for assistive technology; absent draws a hidden mark. */
	readonly label?: string;
	readonly size?: "normal" | "small";
}) {
	const brand = family(model?.model ?? "") ?? vendor(model?.provider ?? "");
	const className = size === "small" ? `${styles.mark} ${styles.small}` : styles.mark;
	if (brand === undefined) {
		return (
			<span
				aria-hidden={label === undefined}
				aria-label={label}
				className={`${className} ${styles.letter}`}
				role="img"
			>
				{initial(model)}
			</span>
		);
	}
	return (
		<span
			aria-hidden={label === undefined}
			aria-label={label}
			className={`${className} ${styles.brand}`}
			data-model-mark={brand}
			role="img"
		>
			<svg aria-hidden="true" fill="currentColor" focusable="false" viewBox="0 0 24 24">
				{marks[brand]}
			</svg>
		</span>
	);
}
