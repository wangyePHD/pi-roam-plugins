import {
	around,
	type Bounds,
	bounded,
	clamp,
	type Frame,
	fit,
	limit,
	type Point,
	type Pose,
	recall,
	remember,
	restore,
	save,
} from "./zoom.ts";

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export function bind(
	view: HTMLDivElement,
	layer: HTMLDivElement,
	key: string,
	report: (percent: number) => void,
	settle: (f: Frame) => void,
) {
	const win = view.ownerDocument.defaultView!;
	const abort = new AbortController();
	const opts = { signal: abort.signal, passive: false };
	const touches = new Map<number, Point>();
	const reduced = () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
	let b: Bounds = { width: 1, height: 1, w: 1, h: 1 },
		p: Pose = restore(b),
		ready = false;
	let requested: number | undefined;
	let paint = 0,
		animation = 0,
		idle = 0,
		percent = 0;
	let lastTap: { point: Point; t: number } | undefined;
	let origin: Point | undefined,
		previous = 0,
		velocity = { x: 0, y: 0 },
		multiple = false,
		swipe = false;
	function local(e: { clientX: number; clientY: number }) {
		const r = view.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}
	function stop() {
		requested = undefined;
		win.cancelAnimationFrame(animation);
		animation = 0;
	}
	function draw() {
		paint = 0;
		layer.style.transform = `translate3d(${p.x}px,${p.y}px,0) scale(${p.z * fit(b)})`;
		const next = Math.round(p.z * 100);
		if (percent !== next) {
			percent = next;
			report(percent);
		}
		view.dataset.movable = String(p.z > 1.00001);
		win.clearTimeout(idle);
		idle = win.setTimeout(() => settle({ ...b, ...p }), 105);
	}
	function set(next: Pose) {
		if (!ready) return;
		if (p.z === next.z && p.x === next.x && p.y === next.y && paint) return;
		p = next;
		if (!paint) paint = win.requestAnimationFrame(draw);
	}
	function resize() {
		const width = layer.offsetWidth,
			height = layer.offsetHeight,
			w = view.clientWidth,
			h = view.clientHeight;
		if (!width || !height || !w || !h) return;
		if (ready && b.width === width && b.height === height && w === b.w && h === b.h) return;
		const old = ready ? save(b, p) : recall(key);
		stop();
		b = { width, height, w, h };
		ready = true;
		set(restore(b, typeof old === "object" ? old : undefined));
	}
	function glide(next: Pose) {
		stop();
		if (reduced()) {
			set(next);
			return;
		}
		const start = win.performance.now(),
			from = p;
		function tick(t: number) {
			const r = 1 - (1 - clamp((t - start) / 195, 0, 1)) ** 3;
			set(
				bounded(b, {
					x: from.x + (next.x - from.x) * r,
					y: from.y + (next.y - from.y) * r,
					z: from.z + (next.z - from.z) * r,
				}),
			);
			animation = r < 1 ? win.requestAnimationFrame(tick) : 0;
			if (!animation) requested = undefined;
		}
		animation = win.requestAnimationFrame(tick);
	}
	function center() {
		return { x: b.w / 2, y: b.h / 2 };
	}
	function zoom(z: number, at = center(), smooth = false) {
		stop();
		const next = around(b, p, z, at);
		if (smooth) glide(next);
		else set(next);
	}
	function reset() {
		glide(restore(b));
	}
	function twice(at: Point) {
		if (p.z > 1.02) reset();
		else zoom(2.5, at, true);
	}
	function inertia() {
		if (reduced()) return;
		let prev = win.performance.now();
		function tick(t: number) {
			const dt = clamp(t - prev, 1, 36);
			prev = t;
			const friction = Math.exp(-dt / 140);
			velocity.x *= friction;
			velocity.y *= friction;
			const next = bounded(b, { ...p, x: p.x + velocity.x * dt, y: p.y + velocity.y * dt });
			if (Math.hypot(velocity.x, velocity.y) < 0.025 || distance(next, p) < 0.03) return;
			set(next);
			animation = win.requestAnimationFrame(tick);
		}
		animation = win.requestAnimationFrame(tick);
	}
	const scroller = view.closest<HTMLElement>("[data-board-scroll]");
	function pan(dx: number, dy: number, pass: boolean) {
		const next = bounded(b, { ...p, x: p.x + dx, y: p.y + dy });
		if (pass && scroller && !view.closest('[data-expanded="true"]') && Math.abs(dy) > Math.abs(dx)) {
			const rest = dy - (next.y - p.y);
			if (Math.abs(rest) > 0.5) {
				const start = scroller.scrollTop;
				scroller.scrollTop -= rest;
				for (const point of touches.values()) point.y += scroller.scrollTop - start;
			}
		}
		set(next);
	}
	view.addEventListener(
		"pointerdown",
		(e) => {
			if (!ready || e.button !== 0 || touches.size >= 2) return;
			if (e.pointerType === "mouse") view.focus({ preventScroll: true });
			stop();
			const point = local(e);
			if (e.pointerType === "mouse") lastTap = undefined;
			touches.set(e.pointerId, point);
			view.setPointerCapture?.(e.pointerId);
			if (touches.size === 1) {
				origin = point;
				multiple = false;
				swipe = false;
				previous = e.timeStamp;
				velocity = { x: 0, y: 0 };
			} else {
				multiple = true;
				lastTap = undefined;
			}
		},
		opts,
	);
	view.addEventListener(
		"pointermove",
		(e) => {
			const before = touches.get(e.pointerId);
			if (!before) return;
			const at = local(e);
			const [a, c] = touches.values();
			touches.set(e.pointerId, at);
			if (c) {
				const [u, v] = touches.values();
				const span = distance(a, c);
				if (span >= 4) set(around(b, p, (p.z * distance(u, v)) / span, middle(a, c), middle(u, v)));
			} else {
				if (origin && distance(origin, at) > 5) swipe = true;
				const dx = at.x - before.x,
					dy = at.y - before.y,
					dt = clamp(e.timeStamp - previous, 5, 48);
				previous = e.timeStamp;
				velocity = { x: clamp(dx / dt, -3, 3), y: clamp(dy / dt, -3, 3) };
				pan(dx, dy, e.pointerType === "touch" && !multiple);
			}
		},
		opts,
	);
	function lift(e: PointerEvent) {
		if (!touches.delete(e.pointerId)) return;
		if (touches.size || multiple || e.type !== "pointerup") return;
		if (swipe) {
			lastTap = undefined;
			if (e.timeStamp - previous < 65 && p.z > 1) inertia();
		} else if (e.pointerType !== "mouse") {
			const point = local(e);
			if (lastTap && e.timeStamp - lastTap.t < 330 && distance(lastTap.point, point) < 32) {
				twice(point);
				lastTap = undefined;
			} else lastTap = { point, t: e.timeStamp };
		}
	}
	for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const)
		view.addEventListener(name, lift, opts);
	view.addEventListener(
		"dblclick",
		(e) => {
			e.preventDefault();
			if (
				!(e as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }).sourceCapabilities
					?.firesTouchEvents &&
				!lastTap &&
				!multiple &&
				!swipe
			)
				twice(local(e));
		},
		opts,
	);
	let gesture = 0;
	view.addEventListener(
		"wheel",
		(e) => {
			if (!ready) return;
			const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? b.h : 1;
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				e.stopPropagation();
				if (!gesture) zoom(p.z * Math.exp(clamp(-e.deltaY * unit * 0.009, -0.55, 0.55)), local(e));
			} else if (p.z > 1.00001) {
				const next = bounded(b, { ...p, x: p.x - e.deltaX * unit, y: p.y - e.deltaY * unit });
				if (distance(next, p) > 0.01) {
					e.preventDefault();
					stop();
					set(next);
				}
			}
		},
		opts,
	);
	// macOS WebKit emits GestureEvents rather than Ctrl+wheel for a trackpad pinch.
	view.addEventListener(
		"gesturestart",
		(e) => {
			e.preventDefault();
			stop();
			gesture = p.z;
		},
		opts,
	);
	view.addEventListener(
		"gesturechange",
		(e) => {
			e.preventDefault();
			const g = e as MouseEvent & { scale: number };
			if (gesture && Number.isFinite(g.scale))
				zoom(gesture * g.scale, Number.isFinite(g.clientX) ? local(g) : center());
		},
		opts,
	);
	view.addEventListener(
		"gestureend",
		(e) => {
			e.preventDefault();
			gesture = 0;
		},
		opts,
	);
	function command(action: string | number) {
		if (!ready) return;
		if (typeof action === "number") {
			zoom(limit(action));
			return;
		}
		if (action === "fit") reset();
		else if (action === "width") glide(bounded(b, { z: b.w / b.width / fit(b), x: 0, y: 0 }));
		else {
			const target = limit((requested ?? p.z) * (action === "in" ? 1.25 : 0.8));
			zoom(target, center(), true);
			if (animation) requested = target;
		}
	}
	view.addEventListener(
		"keydown",
		(e) => {
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (e.key === "+" || e.key === "=") command("in");
			else if (e.key === "-") command("out");
			else if (e.key === "0") reset();
			else if (p.z > 1 && e.key.startsWith("Arrow")) {
				stop();
				pan(
					e.key === "ArrowLeft" ? 60 : e.key === "ArrowRight" ? -60 : 0,
					e.key === "ArrowUp" ? 60 : e.key === "ArrowDown" ? -60 : 0,
					false,
				);
			} else return;
			e.preventDefault();
			e.stopPropagation();
		},
		opts,
	);
	const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(resize);
	observer?.observe(view);
	observer?.observe(layer);
	resize();
	return {
		command,
		destroy() {
			if (ready) remember(key, save(b, p));
			abort.abort();
			observer?.disconnect();
			stop();
			win.cancelAnimationFrame(paint);
			win.clearTimeout(idle);
		},
	};
}
