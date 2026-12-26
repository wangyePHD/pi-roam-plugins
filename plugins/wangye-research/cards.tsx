import { Formula } from "@earendil-works/elanor-markdown/react";
import css from "./cards.module.css";
import type { Metric, Note, Progress } from "./types.ts";

function ProgressValue({ block }: { block: Progress }) {
	const { current, total, title } = block;
	const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : undefined;
	const percent =
		ratio === undefined ? "待定" : `${ratio === 1 ? 100 : Math.min(99.9, Math.round(ratio * 1000) / 10)}%`;
	return (
		<>
			<div className={css.value}>
				<strong>{percent}</strong>
				<span>
					{current} / {total > 0 ? total : "—"}
				</span>
			</div>
			<progress className={css.track} aria-label={title} value={ratio} max={1} />
		</>
	);
}

export function Cards({ blocks }: { blocks: (Metric | Progress)[] }) {
	const counts = new Map<string, number>();
	return (
		<div className={css.grid}>
			{blocks.map((block) => {
				const name = `${block.kind}:${block.title}`;
				const count = counts.get(name) ?? 0;
				counts.set(name, count + 1);
				return (
					<div key={`${name}:${count}`} className={css.card}>
						<div className={css.title}>{block.title}</div>
						{block.kind === "progress" ? (
							<ProgressValue block={block} />
						) : (
							<div className={css.value}>
								<strong>{block.value}</strong>
								{block.unit && <span>{block.unit}</span>}
							</div>
						)}
						{block.note && <div className={css.note}>{block.note}</div>}
					</div>
				);
			})}
		</div>
	);
}

function texSource(text: string) {
	const source = text.trim();
	for (const [left, right] of [
		["$$", "$$"],
		["$", "$"],
		["\\[", "\\]"],
		["\\(", "\\)"],
	]) {
		if (source.length > left.length + right.length && source.startsWith(left) && source.endsWith(right))
			return source.slice(left.length, -right.length).trim();
	}
	return source;
}

export function NoteView({ block }: { block: Note }) {
	switch (block.kind) {
		case "formula":
			return (
				<div className={css.formula}>
					<Formula layout="display" tex={texSource(block.text)} />
				</div>
			);
		case "log":
			return <pre className={css.log}>{block.text}</pre>;
		case "text":
			return <div className={css.text}>{block.text}</div>;
	}
}
