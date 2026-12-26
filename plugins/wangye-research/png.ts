const ns = "http://www.w3.org/2000/svg";
const elements = new Set(
	"svg g title desc defs clipPath path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop".split(
		" ",
	),
);
const geometry =
	"id viewBox preserveAspectRatio transform x y dx dy width height d points r rx ry cx cy x1 x2 y1 y2 clipPathUnits offset gradientUnits gradientTransform fx fy".split(
		" ",
	);
const appearance =
	"color fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset opacity clip-path clip-rule visibility display font-family font-size font-style font-weight font-variant-numeric text-anchor dominant-baseline letter-spacing vector-effect stop-color stop-opacity".split(
		" ",
	);

function safe(value: string) {
	if (/url\s*\(|\\|\/\*/i.test(value) && !/^url\(["']?#[\w.:-]+["']?\)$/i.test(value)) {
		throw new Error("图表含外部资源，无法安全导出");
	}
	return value;
}

// Rebuild static geometry only. Never serialize page CSS, event handlers or active SVG content.
function snapshot(source: Element, win: Window): Element {
	if (
		source.namespaceURI !== ns ||
		!elements.has(source.localName) ||
		source.hasAttribute("href") ||
		source.hasAttribute("xlink:href")
	) {
		throw new Error("图表含外链或不支持的 SVG 元素");
	}
	const copy = source.ownerDocument.createElementNS(ns, source.localName);
	for (const key of geometry) {
		const value = source.getAttribute(key);
		if (value !== null) copy.setAttribute(key, value);
	}
	const css = win.getComputedStyle(source);
	for (const key of appearance) {
		const raw = safe(source.getAttribute(key) ?? "");
		const computed = safe(css.getPropertyValue(key));
		const value = key === "clip-path" && raw.startsWith("url(#") ? raw : computed || raw;
		if (value) copy.setAttribute(key, value);
	}
	for (const child of source.childNodes) {
		if (child.nodeType === 3) copy.append(child.textContent ?? "");
		if (child.nodeType === 1 && !(child as Element).hasAttribute("data-cursor"))
			copy.append(snapshot(child as Element, win));
	}
	return copy;
}

function largest(root: HTMLElement) {
	let best: { svg: SVGSVGElement; width: number; height: number } | undefined;
	for (const svg of root.querySelectorAll("svg")) {
		const rect = svg.getBoundingClientRect();
		const box = svg
			.getAttribute("viewBox")
			?.trim()
			.split(/[\s,]+/)
			.map(Number);
		const width = rect.width || box?.[2] || Number(svg.getAttribute("width"));
		const height = rect.height || box?.[3] || Number(svg.getAttribute("height"));
		if (
			width > 0 &&
			height > 0 &&
			Number.isFinite(width * height) &&
			(!best || width * height > best.width * best.height)
		)
			best = { svg, width, height };
	}
	if (!best) throw new Error("未找到可导出的图表");
	return best;
}

export async function downloadPNG(root: HTMLElement, title: string): Promise<void> {
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	if (!win) throw new Error("当前窗口不可用");
	const { svg, width, height } = largest(root);
	const copy = snapshot(svg, win);
	if (!copy.hasAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${width} ${height}`);
	// Rasterize at the target resolution, with a memory cap for large matrices.
	const scale = Math.min(3, 8192 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
	const canvas = doc.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	copy.setAttribute("width", String(canvas.width));
	copy.setAttribute("height", String(canvas.height));
	const xml = new win.XMLSerializer().serializeToString(copy);
	const url = win.URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
	try {
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("无法创建绘图画布");
		ctx.fillStyle = "#fff";
		for (let node: Element | null = svg; node; node = node.parentElement) {
			const color = win.getComputedStyle(node).backgroundColor;
			if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") {
				ctx.fillStyle = color;
				break;
			}
		}
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		const image = new win.Image();
		image.src = url;
		await image.decode();
		ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
		const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
		if (!png) throw new Error("PNG 编码失败");
		const link = doc.createElement("a");
		link.download = `${
			title
				.replace(/[\\/:*?"<>|]/g, "_")
				.trim()
				.slice(0, 100) || "图表"
		}.png`;
		const download = win.URL.createObjectURL(png);
		try {
			link.href = download;
			doc.body.append(link);
			link.click();
		} finally {
			link.remove();
			win.setTimeout(() => win.URL.revokeObjectURL(download), 1000);
		}
	} finally {
		win.URL.revokeObjectURL(url);
		canvas.width = canvas.height = 0;
	}
}
