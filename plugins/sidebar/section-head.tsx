import { ChevronRightIcon, createPortal } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext } from "react";
import styles from "./section-head.module.css";

// Quiet, distinct silhouettes also distinguish groups without colour. Local paths avoid global SVG ids.
const glyphs = {
	pinned: "M15 3l6 6-4 1-4 5v4l-8-8h4l5-4zM9 15l-6 6",
	working: "M2 12h5l3-8 4 16 3-8h5",
	inbox: "M3 13l3-8h12l3 8v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 13h5l2 3h4l2-3h5",
	snoozed: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
	settled: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6",
	archived: "M3 4h18v4H3zM5 8v12h14V8M10 12h4",
	projects: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18",
	rooms: "M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM5 20v-1a6.5 5 0 0 1 13 0v1M17 5a3.5 3.5 0 0 1 0 6.5M19 14q3 1 3 5M6 5a3.5 3.5 0 0 0 0 6.5M4 14q-3 1-3 5",
	select: "M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M8 11l4 4 9-11",
	collapse: "M6 3l6 6 6-6M6 21l6-6 6 6",
};
export function RailGlyph({ name }: { name: keyof typeof glyphs }) {
	return (
		<svg
			viewBox="0 0 24 24"
			width="16"
			height="16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.85"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			<path d={glyphs[name]} />
		</svg>
	);
}

// The command is a sibling, never inside the disclosure button. A full-width label is a safe drop target.
export function SectionHead({
	kind,
	label,
	count,
	more,
	open,
	toggle,
	badge,
	children,
}: {
	kind: Exclude<keyof typeof glyphs, "select" | "collapse">;
	label: string;
	count?: number;
	more?: boolean;
	open?: boolean;
	toggle?: () => void;
	badge?: ReactNode;
	children?: ReactNode;
}) {
	const title = (
		<>
			<RailGlyph name={kind} />
			<span className={styles.name}>{label}</span>
			{count !== undefined && (
				<span className={styles.count}>
					{count}
					{more ? "+" : ""}
				</span>
			)}
			{badge}
		</>
	);
	return (
		<div className={styles.head} data-sidebar-head={kind}>
			{toggle ? (
				<button type="button" className={styles.label} aria-expanded={open} onClick={toggle}>
					{title}
					<ChevronRightIcon />
				</button>
			) : (
				<h3 className={styles.label}>{title}</h3>
			)}
			{children}
		</div>
	);
}
// A command belongs to its live view, but stays next to the tabs as the groups scroll.
export const ToolSlot = createContext<HTMLDivElement | null>(null);
export function SectionAction({
	icon,
	disabled,
	label,
	title,
	onClick,
}: {
	icon: "select" | "collapse";
	disabled?: boolean;
	label: string;
	title: string;
	onClick: () => void;
}) {
	const slot = useContext(ToolSlot);
	if (!slot) return null;
	return createPortal(
		<button
			disabled={disabled}
			className={styles.action}
			type="button"
			data-sidebar-action={icon}
			title={title}
			aria-label={title}
			onClick={onClick}
		>
			<RailGlyph name={icon} />
			<span>{label}</span>
		</button>,
		slot,
	);
}
