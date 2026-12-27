import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { openPDF } from "./pdf-engine.ts";
import type { Media } from "./types.ts";
import type { Page, Document as PDFDocument } from "./vendor/pdfjs/pdf.js";
import css from "./viewer.module.css";
import { ReadingKey, Viewer } from "./viewer.tsx";
import { crop, type Frame, recall, remember } from "./zoom.ts";

function PageView({
	page,
	title,
	number,
	controls,
}: {
	page: Page;
	title: string;
	number: number;
	controls: React.ReactNode;
}) {
	const surface = useRef<HTMLDivElement>(null);
	const [detail, setDetail] = useState<{ page: Page; frame: Frame }>();
	const update = useCallback((frame: Frame) => setDetail({ page, frame }), [page]);
	const frame = detail?.page === page ? detail.frame : undefined;
	const [error, fail] = useState(false);
	const base = page.getViewport({ scale: 1 });
	useEffect(() => {
		const box = surface.current;
		if (!box) return;
		fail(false);
		let stopped = false;
		const canvas = document.createElement("canvas");
		const ratio = Math.min(
			2048 / Math.max(base.width, base.height),
			Math.sqrt(2400000 / (base.width * base.height)),
			2,
		);
		const viewport = page.getViewport({ scale: ratio });
		canvas.width = Math.max(1, Math.ceil(viewport.width));
		canvas.height = Math.max(1, Math.ceil(viewport.height));
		const task = page.render({ canvas, viewport, transform: [1, 0, 0, 1, 0, 0], annotationMode: 0 });
		box.prepend(canvas);
		task.promise.catch(() => {
			if (!stopped) fail(true);
		});
		return () => {
			stopped = true;
			task.cancel();
			box.replaceChildren();
			page.cleanup();
		};
	}, [page, base.width, base.height]);
	useEffect(() => {
		const box = surface.current;
		if (!frame || !box) return;
		// Render the visible rectangle with overscan, not a potentially enormous 16x page.
		const a = crop(frame, window.devicePixelRatio || 1);
		const canvas = document.createElement("canvas");
		canvas.width = Math.ceil(a.width * a.density);
		canvas.height = Math.ceil(a.height * a.density);
		const viewport = page.getViewport({ scale: (a.w * a.density) / base.width });
		const task = page.render({
			canvas,
			viewport,
			transform: [1, 0, 0, 1, -a.left * a.density, -a.top * a.density],
			annotationMode: 0,
		});
		let stopped = false;
		task.promise
			.then(() => {
				if (stopped) return;
				canvas.style.left = `${(100 * a.left) / a.w}%`;
				canvas.style.top = `${(100 * a.top) / a.h}%`;
				canvas.style.width = `${(100 * canvas.width) / a.density / a.w}%`;
				canvas.style.height = `${(100 * canvas.height) / a.density / a.h}%`;
				box.children.item(1)?.remove();
				box.append(canvas);
			})
			.catch(() => {
				/* keep the low-resolution page on cancellation or canvas memory pressure */
			});
		return () => {
			stopped = true;
			task.cancel();
		};
	}, [frame, page, base.width]);
	return (
		<>
			<Viewer title={title} kind="pdf" onRest={update} suffix={`:page:${number}`} extra={controls}>
				<div
					ref={surface}
					className={css.page}
					style={{ aspectRatio: `${base.width} / ${base.height}` }}
					role="img"
					aria-label={`${title}，第 ${number} 页`}
				/>
			</Viewer>
			{error && <p className={css.notice}>本页无法完整渲染，请下载原件查看。</p>}
		</>
	);
}

// Release offscreen page canvases on large boards; the Blob and reading position stay local.
function NearbyPaper(props: { blob: Blob; title: string; initial: number }) {
	const root = useRef<HTMLDivElement>(null);
	const [near, show] = useState(typeof IntersectionObserver === "undefined");
	useEffect(() => {
		if (!root.current || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting || root.current?.querySelector('[data-expanded="true"]')) show(true);
				else show(false);
			},
			{ rootMargin: "850px 0px" },
		);
		observer.observe(root.current);
		return () => observer.disconnect();
	}, []);
	return (
		<div ref={root}>{near ? <Paper {...props} /> : <div className={css.placeholder}>PDF · {props.title}</div>}</div>
	);
}

function Paper({ blob, title, initial }: { blob: Blob; title: string; initial: number }) {
	const key = `${useContext(ReadingKey)}:page`;
	const [doc, load] = useState<PDFDocument>();
	const [number, go] = useState(() => {
		const saved = recall(key);
		return typeof saved === "number" ? saved : initial;
	});
	const [current, set] = useState<{ page: Page; number: number }>();
	const [error, warn] = useState("");
	useEffect(() => {
		let stopped = false,
			task: ReturnType<typeof openPDF> | undefined;
		async function read() {
			try {
				const data = await blob.arrayBuffer();
				if (stopped) return;
				task = openPDF(new Uint8Array(data));
				const pdf = await task.promise;
				if (stopped) return;
				go((n) => Math.max(1, Math.min(pdf.numPages, n)));
				load(pdf);
			} catch {
				if (!stopped) warn("暂时无法预览这份 PDF。请检查是否加密或损坏，也可下载原件。");
			}
		}
		void read();
		return () => {
			stopped = true;
			void task?.destroy().catch(() => {});
		};
	}, [blob]);
	useEffect(() => {
		if (!doc) return;
		let stopped = false;
		doc.getPage(number)
			.then((page) => {
				if (stopped) return;
				set({ page, number });
				remember(key, number);
				warn("");
			})
			.catch(() => {
				if (!stopped) warn("此页读取失败，请尝试其他页或下载原件。");
			});
		return () => {
			stopped = true;
		};
	}, [doc, number, key]);
	const controls = doc && (
		<div className={css.pages}>
			<button type="button" disabled={number <= 1} aria-label="上一页" onClick={() => go(number - 1)}>
				‹
			</button>
			<input
				key={number}
				type="number"
				inputMode="numeric"
				min={1}
				max={doc.numPages}
				aria-label="页码"
				defaultValue={number}
				onKeyDown={(e) => {
					if (e.key === "Enter") e.currentTarget.blur();
				}}
				onBlur={(e) => {
					const n = e.currentTarget.valueAsNumber;
					if (Number.isInteger(n) && n > 0 && n <= doc.numPages) go(n);
					else e.currentTarget.value = String(number);
				}}
			/>
			<span>/ {doc.numPages}</span>
			<button type="button" disabled={number >= doc.numPages} aria-label="下一页" onClick={() => go(number + 1)}>
				›
			</button>
		</div>
	);
	return (
		<>
			{error && <p className={css.notice}>{error}</p>}
			{current ? (
				<PageView title={title} number={current.number} page={current.page} controls={controls} />
			) : (
				<>
					{!error && <p className={css.notice}>正在打开 PDF…</p>}
					{controls}
				</>
			)}
		</>
	);
}
export function MediaReader({
	block,
	url,
	blob,
	onError,
}: {
	block: Media;
	url: string;
	blob: Blob;
	onError: () => void;
}) {
	return block.kind === "pdf" ? (
		<NearbyPaper blob={blob} title={block.title} initial={block.page ?? 1} />
	) : (
		<Viewer title={block.title} kind="image">
			<img draggable={false} alt={block.title} src={url} onError={onError} />
		</Viewer>
	);
}
