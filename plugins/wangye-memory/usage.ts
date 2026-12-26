import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Usage } from "./types.ts";

const zero: Usage = {
	injections: 0,
	estimated: 0,
	skipped: 0,
	batches: 0,
	prompt: 0,
	output: 0,
	failures: 0,
	queued: 0,
	merged: 0,
};
const counters = (Object.keys(zero) as (keyof Usage)[]).filter((key) => key !== "queued");
const maxBuckets = 4096;

// Keep even project names out of the local counters file.
function keyFor(bucket: string) {
	if (typeof bucket !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,191}$/.test(bucket)) return;
	return createHash("sha256").update(bucket).digest("hex");
}

function increment(row: Usage, delta: Partial<Usage>) {
	if (!delta || typeof delta !== "object" || Array.isArray(delta)) return false;
	let changed = false;
	for (const key of counters) {
		const n = Object.getOwnPropertyDescriptor(delta, key)?.value;
		if (!Number.isSafeInteger(n) || n <= 0 || !Number.isSafeInteger(row[key] + n)) continue;
		row[key] += n;
		changed = true;
	}
	return changed;
}

export class Meter {
	private root: string;
	private dir: string;
	private file: string;
	private rows = new Map<string, Usage>();
	private timer?: ReturnType<typeof setTimeout>;
	private dirty = false;
	private stopped = false;

	constructor(root: string) {
		this.root = root;
		this.dir = join(root, ".local");
		this.file = join(this.dir, "usage.json");
		try {
			if (!this.safe(false)) return;
			const fd = openSync(this.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			try {
				const stat = fstatSync(fd);
				if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) return;
				const data = JSON.parse(readFileSync(fd, "utf8"));
				if (!data || typeof data !== "object" || Array.isArray(data)) return;
				for (const key of Object.keys(data)) {
					if (this.rows.size >= maxBuckets) break;
					const row = { ...zero };
					if (/^[a-f0-9]{64}$/.test(key) && increment(row, data[key])) this.rows.set(key, row);
				}
			} finally {
				closeSync(fd);
			}
		} catch {
			// Missing or corrupt metrics must never block device startup.
		}
	}

	private safe(create: boolean) {
		for (const path of [this.root, this.dir]) {
			if (create && !lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
			if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return false;
		}
		const st = lstatSync(this.file, { throwIfNoEntry: false });
		return st ? st.isFile() && st.nlink === 1 : create;
	}

	read(bucket: string): Usage {
		const key = keyFor(bucket);
		return { ...((key && this.rows.get(key)) || zero) };
	}

	add(bucket: string, delta: Partial<Usage>): void {
		const key = keyFor(bucket);
		if (this.stopped || !key || (this.rows.size >= maxBuckets && !this.rows.has(key))) return;
		const row = this.rows.get(key) ?? { ...zero };
		if (!increment(row, delta)) return;
		this.rows.set(key, row);
		this.dirty = true;
		if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000).unref();
	}

	private flush() {
		this.timer = undefined;
		if (!this.dirty) return;
		try {
			if (!this.safe(true)) return;
			const tmp = `${this.file}.${randomUUID()}`;
			const fd = openSync(tmp, "wx", 0o600);
			try {
				try {
					writeFileSync(fd, JSON.stringify(Object.fromEntries(this.rows)));
				} finally {
					closeSync(fd);
				}
				renameSync(tmp, this.file);
				this.dirty = false;
			} catch {
				unlinkSync(tmp);
			}
		} catch {
			// Retain in-memory totals and retry on the next batch or stop.
		}
	}

	stop(): void {
		this.stopped = true;
		clearTimeout(this.timer);
		this.flush();
	}
}
