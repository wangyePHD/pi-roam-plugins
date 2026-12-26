import { idOf, type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { parseFeed } from "./feed.ts";
import mon from "./monitor.module.css";
import { isMonitor, monitor } from "./monitor.tsx";
import s from "./panel.module.css";
import type { Block, Feed, Media } from "./types.ts";
import { validate } from "./validate.ts";

const keys = ["location"] as const;
const fields = [] as const;
type Props = { session: SessionId; block: Feed | Media; draw: (b: Block) => ReactNode };
export function Source(props: Props) {
	const agents = useThings(props.session, { kind: AgentKind });
	const row = agents.kind === "ready" ? agents.rows.at(-1) : undefined;
	const thing = useThing(AgentKind, props.session, row?.from === null ? idOf(AgentKind, row) : undefined, keys);
	const where = thing.kind === "ready" ? thing.held.data.location : null;
	if (!where)
		return (
			<div className={s.muted}>
				{agents.kind === "loading" || thing.kind === "loading" ? "正在定位文件…" : "当前会话未关联可读工作目录"}
			</div>
		);
	return (
		<FileContent
			key={JSON.stringify([props.session, where.machine, where.folder, props.block])}
			{...props}
			machine={where.machine}
			folder={where.folder}
		/>
	);
}
async function limited(url: string, limit: number, signal: AbortSignal) {
	const r = await fetch(url, { signal, redirect: "error", cache: "no-store" });
	if (!r.ok || !r.body) throw Error();
	const reader = r.body.getReader();
	const parts: BlobPart[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.length;
			if (total > limit) throw Error();
			parts.push(value.slice());
		}
		return new Blob(parts);
	} finally {
		await reader.cancel().catch(() => {});
		reader.releaseLock();
	}
}
function FileContent({ session, folder, machine, block, draw }: Props & { folder: string; machine: MachineId }) {
	const hold = useHeld(Files, { workspace: session, machine }, fields);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction(files);
	const [paused, pause] = useState(false);
	const [seq, refresh] = useState(0);
	const [url, setURL] = useState("");
	const [value, setValue] = useState<Block>();
	const [stamp, mark] = useState("");
	const [failure, fail] = useState("");
	const [zoom, scale] = useState(false);
	const spec = JSON.stringify(block);
	// biome-ignore lint/correctness/useExhaustiveDependencies: manual refresh restarts a read
	useEffect(() => {
		if (!files || paused) return;
		const def: Feed | Media = JSON.parse(spec);
		if (def.kind !== "feed") setURL("");
		const controller = new AbortController();
		let timer: number | undefined;
		let previous = "";
		let objectURL = "";
		const path = `${folder.replace(/[\\/]+$/, "")}/${def.path}`;
		async function read() {
			if (!files || controller.signal.aborted) return;
			try {
				if (!document.hidden) {
					const result = await overlap(async (ctx) => {
						const signal = AbortSignal.any([
							controller.signal,
							AbortSignal.timeout(20000),
							...(ctx.abortSignal ? [ctx.abortSignal] : []),
						]);
						const c = withAbortSignal(signal, ctx);
						const entry = await files.info({ path }, c);
						const limit =
							def.kind === "pdf" ? 32 * 1024 * 1024 : def.kind === "image" ? 16 * 1024 * 1024 : 4 * 1024 * 1024;
						if (entry.size > limit || entry.kind !== "file") throw Error();
						const signature = `${entry.size}-${entry.modified}`;
						if (previous === signature) return;
						const { url } = await files.download({ path, lasts: "once" }, c);
						const blob = await limited(url, limit, signal);
						if (def.kind === "feed") {
							const parsed = parseFeed(await blob.text(), def.view, def.title);
							validate([parsed]);
							return { parsed, signature };
						}
						const ext = def.path.split(".").at(-1)?.toLowerCase();
						const type = def.kind === "pdf" ? "application/pdf" : `image/${ext === "jpg" ? "jpeg" : ext}`;
						return { blob: blob.slice(0, blob.size, type), signature };
					});
					if (controller.signal.aborted) return;
					if (result.kind !== "done") throw Error();
					const data = result.value;
					if (data) {
						if (data.parsed) setValue(data.parsed);
						if (data.blob) {
							objectURL = URL.createObjectURL(data.blob);
							setURL(objectURL);
						}
						previous = data.signature;
						mark(new Date().toLocaleTimeString());
					}
					fail("");
				}
			} catch {
				if (!controller.signal.aborted) fail("读取失败，请检查工作目录、权限、文件大小和格式。");
			}
			if (!controller.signal.aborted && (def.kind === "feed" || document.hidden))
				timer = window.setTimeout(read, def.kind === "feed" ? (def.seconds ?? 10) * 1000 : 1500);
		}
		void read();
		return () => {
			controller.abort();
			clearTimeout(timer);
			if (objectURL) URL.revokeObjectURL(objectURL);
		};
	}, [files, folder, spec, paused, seq, overlap]);
	if (!files) return <p>{hold.kind === "loading" ? "连接中…" : "文件访问不可用"}</p>;
	if (block.kind === "feed" && isMonitor(block.path))
		return (
			<div className={mon.box}>
				{failure && <p className={s.error}>{failure}</p>}
				{value ? (monitor(block.path, value) ?? draw(value)) : "正在读取…"}
				<div className={mon.controls}>
					<span title={block.path}>{paused ? "已暂停" : stamp}</span>
					<button type="button" onClick={() => pause(!paused)}>
						{paused ? "继续" : "暂停"}
					</button>
					<button type="button" disabled={paused} onClick={() => refresh(seq + 1)}>
						刷新
					</button>
				</div>
			</div>
		);
	return (
		<>
			<div className={s.source}>
				<span title={block.path}>{block.path}</span>
				{block.kind === "feed" && (
					<button type="button" onClick={() => pause(!paused)}>
						{paused ? "继续" : `暂停 · ${block.seconds ?? 10}s`}
					</button>
				)}
				<button type="button" disabled={paused} onClick={() => refresh(seq + 1)}>
					重读
				</button>
			</div>
			{failure && (
				<p className={s.error}>
					{failure}
					{stamp && ` 上次成功 ${stamp}`}
				</p>
			)}
			{block.kind === "feed" ? (
				value ? (
					<>
						{draw(value)}
						<small>最后更新 {stamp}</small>
					</>
				) : null
			) : (
				url && (
					<>
						{block.kind === "pdf" ? (
							<iframe className={s.pdf} src={`${url}#page=${block.page ?? 1}`} title={block.title} />
						) : (
							<div className={s.photo}>
								<button type="button" data-zoom={zoom} onClick={() => scale(!zoom)} title="切换原图尺寸">
									<img alt={block.title} src={url} onError={() => fail("无法解码图片")} />
								</button>
							</div>
						)}
						<div className={s.source}>
							<span>{block.caption}</span>
							<a download={block.path.split("/").at(-1)} href={url}>
								下载原件
							</a>
						</div>
					</>
				)
			)}
		</>
	);
}
