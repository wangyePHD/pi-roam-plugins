import { avatarOf } from "./avatars.ts";
import styles from "./model-logo.module.css";

// Locally drawn marks, not third-party SVG assets. No remote images or document-wide SVG ids.
const marks = {
	claude: [0, 26, 49, 73, 100, 127, 153, 180, 207, 235, 260, 285, 311, 335].map((angle, i) => (
		<path
			key={angle}
			transform={`rotate(${angle} 12 12)`}
			d={i % 2 ? "M10.5 13 11 2 13 2.4 13 13Z" : "M10.5 13 10 .8 12 .5 13.4 13Z"}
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
		<>
			<path d="M12 0Q13.5 10.5 24 12Q13.5 13.5 12 24Q10.5 13.5 0 12Q10.5 10.5 12 0" />
			<path d="M0 12Q10.5 10.5 12 0Q12 10 0 12" fill="#e66b64" />
			<path d="M12 24Q10.5 13.5 0 12Q11 13 15 17Q12.7 19.5 12 24" fill="#9264eb" />
		</>
	),
	deepseek: (
		<path
			fillRule="evenodd"
			d="M1 13C3 6 9 5 14 10L18 14Q20 12 18 9Q15 7 16 4Q19 4 20 7Q21 5 24 5Q24 9 21 10C21 22 7 24 1 13ZM3 13Q9 20 15 17C10 16 10 9 3 13ZM7 10a1 1 0 1 0 2 0a1 1 0 1 0-2 0"
		/>
	),
	mistral: <path d="M2 3h4v4h4v4h4V7h4V3h4v18h-4V11h-4v4h-4v-4H6v10H2Z" />,
	// MiniMax's mark, redrawn from the CC0 simple-icons path (not copied as an asset).
	minimax: (
		<path d="M11.43 3.92a.86.86 0 1 0-1.718 0v14.236a1.999 1.999 0 0 1-3.997 0V9.022a.86.86 0 1 0-1.718 0v3.87a1.999 1.999 0 0 1-3.997 0V11.49a.57.57 0 0 1 1.139 0v1.404a.86.86 0 0 0 1.719 0V9.022a1.999 1.999 0 0 1 3.997 0v9.134a.86.86 0 0 0 1.719 0V3.92a1.998 1.998 0 1 1 3.996 0v11.788a.57.57 0 1 1-1.139 0zm10.572 3.105a2 2 0 0 0-1.999 1.997v7.63a.86.86 0 0 1-1.718 0V3.923a1.999 1.999 0 0 0-3.997 0v16.16a.86.86 0 0 1-1.719 0V18.08a.57.57 0 0 0-1.138 0v2a1.998 1.998 0 0 0 3.996 0V3.92a.86.86 0 1 1 1.719 0v12.73a1.999 1.999 0 0 0 3.996 0V9.023a.86.86 0 1 1 1.72 0v6.686a.57.57 0 0 0 1.138 0V9.022a2 2 0 0 0-1.998-1.997" />
	),
};

type Brand = keyof typeof marks;

function family(value: string): Brand | undefined {
	// Model ids can include a router, a vendor namespace and/or a revision.
	const tokens = value.toLowerCase().split(/[^a-z0-9]+/);
	for (const token of tokens.reverse()) {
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

type Props = {
	model?: string | undefined;
	provider?: string | undefined;
	name?: string | undefined;
	id: string;
	title: string;
	small?: boolean;
};

export function ModelLogo({ model, provider, name, id, title, small }: Props) {
	const label = name?.trim() || model?.trim() || undefined;
	const brand = family(model ?? "") ?? family(name ?? "") ?? vendor(provider ?? "");
	const className = small ? `${styles.logo} ${styles.small}` : styles.logo;
	if (!brand) {
		const avatar = avatarOf(id, title);
		return (
			<span className={className} title={label} aria-hidden="true" style={{ background: avatar.background }}>
				{avatar.label}
			</span>
		);
	}
	return (
		<span className={className} data-model-logo={brand} title={label} role="img" aria-label={label || provider}>
			<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
				{marks[brand]}
			</svg>
		</span>
	);
}
