import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Cards, NoteView } from "./cards.tsx";
import { MatrixPlot } from "./matrix.tsx";
import s from "./panel.module.css";
import { Plot } from "./plot.tsx";
import { Dashboard } from "./plugin.ts";
import { downloadPNG } from "./png.ts";
import { Source } from "./source.tsx";
import { GridTable, saveCSV } from "./table.tsx";
import type { Block, Cmd, Metric, Progress, Snapshot } from "./types.ts";
import { ReadingKey } from "./viewer.tsx";

const fields = [] as const;
class Boundary extends Component<{ children: ReactNode; revision: number }> {
	state = { bad: false };
	static getDerivedStateFromError() {
		return { bad: true };
	}
	componentDidUpdate(prev: Readonly<{ revision: number }>) {
		if (prev.revision !== this.props.revision && this.state.bad) this.setState({ bad: false });
	}
	render() {
		return this.state.bad ? <span className={s.error}>此区块无法显示，请检查数据。</span> : this.props.children;
	}
}
function draw(b: Block): ReactNode {
	switch (b.kind) {
		case "line":
		case "bar":
		case "scatter":
			return <Plot block={b} onCSV={() => saveCSV(b)} />;
		case "heatmap":
		case "box":
			return <MatrixPlot block={b} />;
		case "table":
			return <GridTable block={b} />;
		case "text":
		case "log":
		case "formula":
			return <NoteView block={b} />;
		default:
			return null;
	}
}
function Tile({ block, session }: { block: Block; session: SessionId }) {
	const root = useRef<HTMLElement>(null);
	const [error, warn] = useState(false);
	const chart = ["line", "scatter", "bar", "heatmap", "box"].includes(block.kind === "feed" ? block.view : block.kind);
	return (
		<section ref={root} className={s.tile}>
			<header className={s.line}>
				<h3>{block.title}</h3>
				{chart && (
					<button
						type="button"
						title="导出高分辨率图片"
						onClick={() => {
							warn(false);
							if (root.current) void downloadPNG(root.current, block.title).catch(() => warn(true));
						}}
					>
						PNG
					</button>
				)}
			</header>
			{error && <small className={s.error}>请等图表加载后重试</small>}
			{block.kind === "feed" || block.kind === "image" || block.kind === "pdf" ? (
				<Source session={session} block={block} draw={draw} />
			) : (
				draw(block)
			)}
		</section>
	);
}
function layout(blocks: Block[]) {
	const result: { index: number; block: Block | (Metric | Progress)[] }[] = [];
	for (const [index, b] of blocks.entries()) {
		const last = result.at(-1)?.block;
		if (b.kind === "metric" || b.kind === "progress") {
			if (Array.isArray(last)) last.push(b);
			else result.push({ index, block: [b] });
		} else result.push({ index, block: b });
	}
	return result;
}
export function Panel({ session }: { session: SessionId }) {
	return <WorkspacePanel key={session} session={session} />;
}
function WorkspacePanel({ session }: { session: SessionId }) {
	const hold = useHeld(Dashboard, { session }, fields);
	const remote = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction(remote);
	const [snapshot, set] = useState<Snapshot>();
	const [error, warn] = useState("");
	const [confirm, ask] = useState("");
	const [wide, expand] = useState(false);
	const [busy, wait] = useState(false);
	const latest = useRef(-1);
	const frame = useRef<HTMLElement>(null);

	const request = useCallback(
		async (cmd: Cmd | { op: "status" }) => {
			if (!remote) return;
			const result = await overlap(async (ctx) =>
				JSON.parse((await remote.run({ json: JSON.stringify(cmd) }, ctx)).json),
			);
			if (result.kind !== "done") throw Error("看板连接中断");
			if (result.value.error) throw Error(result.value.error);
			return result.value;
		},
		[remote, overlap],
	);
	const load = useCallback(
		async (cmd: Cmd) => {
			try {
				const next: Snapshot = await request(cmd);
				if (next && next.version >= latest.current) {
					latest.current = next.version;
					set(next);
					warn("");
					ask("");
				}
			} catch (e) {
				ask("");
				warn(e instanceof Error ? e.message : "刷新失败");
			}
		},
		[request],
	);
	useEffect(() => {
		if (!remote) return;
		let ended = false;
		let timer: number | undefined;
		async function tick() {
			if (ended) return;
			try {
				if (!document.hidden) {
					const status = await request({ op: "status" });
					if (!ended && status && status.version > latest.current) await load({ op: "list" });
				}
			} catch {
				if (!ended) {
					latest.current = -1;
					set(undefined);
					ask("");
					warn("连接中断或权限已变更，正在重试…");
				}
			}
			if (!ended) timer = window.setTimeout(tick, 1800);
		}
		void tick();
		return () => {
			ended = true;
			clearTimeout(timer);
		};
	}, [remote, request, load]);
	useEffect(() => {
		if (!wide) return;
		const el = frame.current;
		if (el?.showPopover) {
			el.setAttribute("popover", "manual");
			try {
				el.showPopover();
			} catch {
				el.removeAttribute("popover");
			}
		}
		const onEscape = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				expand(false);
			}
		};
		window.addEventListener("keydown", onEscape);
		return () => {
			window.removeEventListener("keydown", onEscape);
			if (el?.hasAttribute("popover")) {
				el.hidePopover();
				el.removeAttribute("popover");
			}
		};
	}, [wide]);
	const b = snapshot?.boards.find((x) => x.id === snapshot.active);
	const change = async (cmd: Cmd) => {
		if (busy) return;
		wait(true);
		try {
			await load(cmd);
		} finally {
			wait(false);
		}
	};
	return (
		<section ref={frame} className={s.panel} data-wide={wide} aria-label="科研看板工作区">
			<header className={s.toolbar}>
				<svg
					width="19"
					height="19"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.7"
					strokeLinecap="round"
					strokeLinejoin="round"
					aria-hidden="true"
				>
					<rect x="2.5" y="3.5" width="19" height="17" rx="3" />
					<path d="m6 15 4-5 4 3 4-6" />
				</svg>
				<strong>科研看板</strong>
				<span className={s.space} />
				<button type="button" disabled={!remote || busy} onClick={() => void change({ op: "list" })}>
					刷新
				</button>
				<button type="button" aria-pressed={wide} onClick={() => expand(!wide)}>
					{wide ? "退出全屏" : "全屏"}
				</button>
			</header>
			{(error || hold.kind === "failed") && (
				<div className={s.error} role="alert">
					{error || "无法访问科研看板"}
				</div>
			)}
			{remote && snapshot && (
				<>
					{snapshot.boards.length > 0 && (
						<nav className={s.tabs} aria-label="实验看板">
							{snapshot.boards.map((x) => (
								<button
									type="button"
									key={x.id}
									disabled={busy}
									aria-pressed={x.id === snapshot.active}
									onClick={() => {
										if (x.id !== snapshot.active) void change({ op: "show", id: x.id });
									}}
								>
									{x.title}
								</button>
							))}
						</nav>
					)}
					{b ? (
						<div className={s.body} key={b.id} data-board-scroll="">
							<div className={s.line}>
								<span className={s.muted}>
									修订 {b.revision} · {new Date(b.updated).toLocaleString()}
								</span>
								<span className={s.space} />
								{confirm === `${b.id}:${b.revision}` ? (
									<>
										<button type="button" onClick={() => ask("")}>
											取消
										</button>
										<button
											type="button"
											className={s.error}
											disabled={busy}
											onClick={() => void change({ op: "remove", id: b.id, revision: b.revision })}
										>
											确认删除
										</button>
									</>
								) : (
									<button type="button" onClick={() => ask(`${b.id}:${b.revision}`)}>
										删除看板
									</button>
								)}
							</div>
							{!b.blocks.length && <div className={s.empty}>此看板暂无区块，等待添加数据。</div>}
							<div className={s.grid}>
								{layout(b.blocks).map(({ index, block }) => (
									<div
										key={`${index}-${Array.isArray(block) ? "cards" : block.kind}`}
										className={Array.isArray(block) ? s.full : s.slot}
									>
										<Boundary revision={b.revision}>
											{Array.isArray(block) ? (
												<Cards blocks={block} />
											) : (
												<ReadingKey.Provider
													value={JSON.stringify([
														session,
														b.id,
														index,
														block.kind,
														block.title,
														"path" in block ? block.path : null,
														"page" in block ? block.page : null,
													])}
												>
													<Tile block={block} session={session} />
												</ReadingKey.Provider>
											)}
										</Boundary>
									</div>
								))}
							</div>
						</div>
					) : (
						<div className={s.empty}>
							<svg viewBox="0 0 148 54" width="148" aria-hidden="true">
								<path
									d="M2 46 26 34 41 37 62 15 81 24 101 12 116 18 146 4"
									stroke="currentColor"
									strokeWidth="2.5"
									fill="none"
								/>
								<path
									d="M2 50 26 39 41 42 62 30 81 39 101 22 116 28 146 21"
									stroke="currentColor"
									strokeDasharray="3 3"
									fill="none"
								/>
							</svg>
							<h3>等待第一组实验数据</h3>
							<p>在左侧对话中告诉我想看什么，例如：</p>
							<q>把 metrics.csv 里的训练曲线和验证曲线放到科研看板，每 10 秒刷新。</q>
						</div>
					)}
				</>
			)}
		</section>
	);
}
