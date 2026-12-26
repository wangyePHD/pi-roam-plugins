import { createHash } from "node:crypto";
import type { Turn } from "./types.ts";

type Callback = (session: string, binding: string, turns: Turn[], signal: AbortSignal) => Promise<void>;
type Session = {
	binding: string;
	controller: AbortController;
	pending: Turn[];
	recent: string[];
	count: number;
	timer?: ReturnType<typeof setTimeout>;
	tail?: Promise<void>;
};
type Batch = { session: string; state: Session; turns: Turn[]; done: () => void };

// Bound both the idle dedup cache and work waiting behind a slow local model.
const maxSessions = 64;
const maxTurns = 25;
export class BatchQueue {
	private callback: Callback;
	private sessions = new Map<string, Session>();
	private ready: Batch[] = [];
	private running = false;
	private stopped = false;

	constructor(callback: Callback) {
		this.callback = callback;
	}

	add(session: string, binding: string, turn: Turn): boolean {
		if (this.stopped) return false;
		let state = this.sessions.get(session);
		if (state && state.binding !== binding) {
			this.cancel(session);
			state = undefined;
		}
		if (turn.question.length + turn.answer.length > 16384) return false;
		if (!state) {
			if (this.sessions.size >= maxSessions) {
				const idle = [...this.sessions].find(([, entry]) => !entry.count);
				if (!idle) return false;
				this.sessions.delete(idle[0]);
			}
			state = { binding, controller: new AbortController(), pending: [], recent: [], count: 0 };
		}
		if (state.count >= maxTurns) return false;
		const key = createHash("sha256")
			.update(JSON.stringify([turn.question, turn.answer]))
			.digest("hex");
		if (state.recent.includes(key)) return true;
		state.recent.push(key);
		if (state.recent.length > maxTurns) state.recent.shift();
		this.sessions.delete(session);
		this.sessions.set(session, state);
		state.pending.push({ question: turn.question, answer: turn.answer });
		state.count++;
		clearTimeout(state.timer);
		if (state.pending.length === 5) void this.flush(session);
		else {
			state.timer = setTimeout(() => void this.flush(session), 90_000);
			state.timer.unref();
		}
		return true;
	}
	// Includes sealed batches and the current callback until it settles.
	size(session: string): number {
		return this.sessions.get(session)?.count ?? 0;
	}

	cancel(session: string): void {
		const state = this.sessions.get(session);
		if (!state) return;
		this.sessions.delete(session);
		clearTimeout(state.timer);
		this.ready = this.ready.filter((batch) => {
			if (batch.state !== state) return true;
			batch.done();
			return false;
		});
		state.controller.abort();
	}

	async flush(session: string): Promise<void> {
		const state = this.sessions.get(session);
		if (!state) return;
		if (!state.pending.length) return state.tail;
		clearTimeout(state.timer);
		delete state.timer;
		const turns = state.pending;
		state.pending = [];
		const tail = new Promise<void>((done) => this.ready.push({ session, state, turns, done }));
		state.tail = tail;
		if (!this.running) void this.drain();
		return tail;
	}

	private async drain() {
		this.running = true;
		for (let batch = this.ready.shift(); batch; batch = this.ready.shift()) {
			const { session, state, turns, done } = batch;
			const count = turns.length;
			try {
				await this.callback(session, state.binding, turns, state.controller.signal);
			} catch {
				// Best effort only: discard failed work, never retry or switch providers.
			} finally {
				state.count -= count;
				done();
			}
		}
		this.running = false;
	}

	stop(): void {
		this.stopped = true;
		for (const session of this.sessions.keys()) this.cancel(session);
	}
}
