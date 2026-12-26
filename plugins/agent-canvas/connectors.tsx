import { memo } from "react";
import styles from "./canvas.module.css";
import { type CanvasLayout, connectorPath } from "./layout.ts";

/**
 * The edges from the main node to each subagent node, drawn once per layout or highlight change (never per clock tick
 * or status report): world coordinates, under the nodes. A hovered or selected subagent's edge lights up; a running
 * subagent's edge carries a quiet moving dash.
 */
export const Connectors = memo(function Connectors({
	layout,
	running,
	hovered,
	selected,
}: {
	readonly layout: CanvasLayout;
	readonly running: ReadonlySet<string>;
	readonly hovered: string | null;
	readonly selected: string | null;
}) {
	return (
		<svg
			aria-hidden="true"
			className={styles.edges}
			focusable="false"
			height={layout.height}
			viewBox={`0 0 ${layout.width} ${layout.height}`}
			width={layout.width}
		>
			{layout.subs.map((sub) => {
				const active = hovered === sub.id || selected === sub.id;
				const moving = running.has(sub.id);
				const d = connectorPath(layout.main, sub);
				return (
					<g data-agent-edge={sub.id} key={sub.id}>
						<path
							className={active ? `${styles.edge} ${styles.edgeActive}` : styles.edge}
							data-active={active || undefined}
							data-running={moving || undefined}
							d={d}
							vectorEffect="non-scaling-stroke"
						/>
						{moving ? (
							<path
								className={styles.edgeMotion}
								data-agent-edge-motion={sub.id}
								d={d}
								vectorEffect="non-scaling-stroke"
							/>
						) : null}
					</g>
				);
			})}
		</svg>
	);
});
