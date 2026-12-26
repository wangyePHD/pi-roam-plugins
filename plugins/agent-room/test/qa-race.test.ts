// Real room references and storage, deterministic runner. Stopping a handle and receiving its last events
// are deliberately independent: a killed process can take time to close its streams.
import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, isChordError, until } from "@earendil-works/pi-roam/v1";
import { kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RoomKind, type RoomMember } from "../contract.ts";
import { agentRoomPlugin } from "../plugin.ts";
import type { RunRequest, RunResult } from "../runner.ts";
import server, { setRunner } from "../server.ts";

function member(id: string): RoomMember {
	return {
		id,
		model: id,
		role: id,
		harness: "pi",
		lead: id === "host",
		instruction: "",
		write: false,
		status: "queued",
		output: "",
		error: "",
		durationMs: 0,
		tokens: 0,
		costUsd: 0,
	};
}
const roster = ["host", "dev", "qa"].map(member);
const plan = JSON.stringify({
	assignments: [
		{ member: 2, task: "build" },
		{ member: 3, task: "inspect" },
	],
});
const ask = JSON.stringify({ action: "ask", questions: [{ member: 3, question: "details?" }] });
const final = JSON.stringify({ action: "final", final: "finished" });
const invalid = (error: unknown) => isChordError(error, "invalid");

function call(req: RunRequest, emit?: (chunk: string) => void) {
	const { promise: done, resolve, reject } = Promise.withResolvers<RunResult>();
	return {
		req,
		done,
		reject,
		emit: (text: string) => emit?.(text),
		stops: 0,
		stop() {
			this.stops++;
		},
		reply(text: string, overrides: Partial<RunResult> = {}) {
			resolve({
				ok: true,
				harness: req.harness,
				model: req.model ?? null,
				text,
				error: null,
				exitCode: 0,
				durationMs: 3,
				tokens: 7,
				costUsd: 0.01,
				...overrides,
			});
		},
	};
}

function broken(req: RunRequest) {
	return {
		stop() {},
		done: Promise.resolve({
			ok: true,
			harness: req.harness,
			model: null,
			get text(): string {
				throw new Error("broken result");
			},
			error: null,
			exitCode: 0,
			durationMs: 0,
		}),
	};
}

async function setup(t: TestContext) {
	const calls: ReturnType<typeof call>[] = [];
	setRunner((req, emit) => {
		const next = call(req, emit);
		calls.push(next);
		return next;
	});
	const k = await kindServer(
		{ name: agentRoomPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		RoomKind,
		context,
	);
	const releases = new Set<() => Promise<void>>();
	t.after(async () => {
		await Promise.all([...releases].map((release) => release()));
		await k.close();
	});
	const person = await k.person("Race");
	async function room(members = [member("first")], task = "one", shared = false) {
		const thing = await k.thingIn(k.pi, task);
		const users = shared ? [person, await k.person("Peer")] : [person];
		for (const user of users) await k.role(k.pi, thing, { kind: "person", person: user.person }, "participant");
		const { held, release } = await k.holders(users, k.pi, thing);
		releases.add(release);
		const [{ ref, ctx }, peer] = held;
		await ref.configure!({ task, cwd: `/${task}`, members }, ctx);
		return {
			thing,
			ref,
			ctx,
			peer,
			done: () => until(ref.status!, (status) => status === "done", within("room done", ctx)),
			async release() {
				releases.delete(release);
				await release();
			},
		};
	}
	async function wait(index: number) {
		for (let i = 0; !calls[index] && i < 500; i++) await tick();
		assert.ok(calls[index], `missing call #${index + 1}`);
		return calls[index];
	}
	return { k, room, calls, wait, person };
}

it("admits only one turn from simultaneous start, public and private requests by two people", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, peer, done } = await room(undefined, "one", true);
	const results = await Promise.allSettled(
		Array.from({ length: 48 }, (_, i) => {
			const p = i % 2 ? peer : { ref, ctx };
			return i % 3 === 0
				? p.ref.start!(p.ctx)
				: p.ref.followUp!({ message: "again", memberId: i % 3 === 1 ? "first" : "" }, p.ctx);
		}),
	);
	assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
	for (const result of results) if (result.status === "rejected") assert.ok(invalid(result.reason));
	assert.equal(calls.length, 1);
	calls[0].reply("winner");
	await done();
	assert.deepEqual(
		ref.chat!.value.map((e) => e.kind),
		["user", "member"],
	);
	assert.equal(ref.chat!.value[0].calls?.length, 1);
	assert.equal(peer.ref.members!.value[0].tokens, 7);
});

it("rejects live configuration patches across references without corrupting the runner snapshot", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, peer, done } = await room(undefined, "one", true);
	await ref.start!(ctx);
	for (const patch of [{ task: "other" }, { mode: "other" }, { cwd: "/other" }, { members: [member("other")] }]) {
		await assert.rejects(peer.ref.configure!(patch, peer.ctx), invalid);
	}
	calls[0].reply("only answer");
	await done();
	assert.equal(ref.task!.value, "one");
	assert.equal(ref.cwd!.value, "/one");
	assert.equal(ref.members!.value[0].output, "only answer");
	await peer.ref.configure!({ task: "after" }, peer.ctx);
	assert.equal(ref.task!.value, "after");
});

for (const action of ["start", "private"]) {
	it(`${action} racing a configuration commit never launches the obsolete writable member`, async (t) => {
		const { room, calls } = await setup(t);
		const { ref, ctx, peer, done } = await room([{ ...member("first"), write: true }], "one", true);
		const save = ref.configure!({ task: "new", cwd: "/new", members: [{ ...member("first"), model: "new" }] }, ctx);
		const launch = () =>
			action === "start"
				? peer.ref.start!(peer.ctx)
				: peer.ref.followUp!({ message: "now", memberId: "first" }, peer.ctx);
		const [saved, launched] = await Promise.allSettled([save, launch()]);
		assert.equal(saved.status, "fulfilled");
		if (launched.status === "rejected") {
			assert.ok(invalid(launched.reason));
			assert.equal(calls.length, 0);
			await launch();
		}
		assert.equal(calls.length, 1);
		assert.equal(calls[0].req.write, false);
		assert.equal(calls[0].req.model, "new");
		assert.equal(calls[0].req.cwd, "/new");
		assert.match(calls[0].req.prompt, /new/);
		assert.equal(ref.chat!.value[0].text, action === "start" ? "new" : "now");
		calls[0].reply("ok");
		await done();
	});
}

it("stopping an idle room is a no-op even with queued cards", async (t) => {
	const { room } = await setup(t);
	const { ref, ctx } = await room();
	await ref.stop!(ctx);
	assert.equal(ref.status!.value, "idle");
	assert.equal(ref.members!.value[0].status, "queued");
});

it("repeated stops signal every unfinished worker exactly once even if the first stop throws", async (t) => {
	const { room, calls, wait } = await setup(t);
	const { ref, ctx } = await room(roster);
	await ref.start!(ctx);
	calls[0].reply(plan);
	await wait(2);
	calls[1].stop = () => {
		calls[1].stops++;
		throw new Error("gone");
	};
	await Promise.all(Array.from({ length: 12 }, () => ref.stop!(ctx)));
	assert.deepEqual(
		calls.map((c) => c.stops),
		[0, 1, 1],
	);
	assert.deepEqual(
		ref.members!.value.map((m) => m.status),
		["done", "stopped", "stopped"],
	);
	assert.equal(ref.status!.value, "done");
});

it("stop during admission cannot launch an untracked runner", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, peer } = await room(undefined, "one", true);
	await Promise.all([ref.start!(ctx), peer.ref.stop!(peer.ctx)]);
	await tick();
	assert.equal(ref.status!.value, "done");
	assert.equal(ref.members!.value[0].status, "stopped");
	assert.ok(calls.every((c) => c.stops === 1));
});

it("starts again immediately after stop and ignores the old handle's late success and streams", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	await ref.start!(ctx);
	await ref.stop!(ctx);
	assert.equal(calls[0].stops, 1);
	await ref.followUp!({ message: "next" }, ctx);
	calls[0].emit("old preview");
	calls[0].reply("old success", { tokens: 100 });
	await tick();
	await assert.rejects(ref.start!(ctx), invalid);
	assert.equal(ref.status!.value, "running");
	assert.equal(ref.members!.value[0].output, "");
	calls[1].reply("fresh");
	await done();
	assert.equal(ref.members!.value[0].output, "fresh");
	assert.deepEqual(
		ref
			.chat!.value.filter((e) => e.kind === "user")
			.at(-1)
			?.calls?.map((c) => c.tokens),
		[7],
	);
	assert.ok(!ref.chat!.value.some((e) => e.text === "old success"));
});

it("does not let an already resolved callback overwrite the next run's live preview", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	await ref.start!(ctx);
	calls[0].reply("finished");
	await done();
	await ref.start!(ctx);
	calls[1].emit("live");
	await until(ref.members!, (ms) => ms[0].output === "live", within("new preview", ctx));
	calls[0].emit("late");
	await tick();
	assert.equal(ref.members!.value[0].output, "live");
	calls[1].reply("second");
	await done();
	assert.equal(ref.members!.value[0].tokens, 14);
});

it("a facet reload stops active handles and heals orphaned state before reuse", async (t) => {
	const { room, calls, k, person } = await setup(t);
	const { thing, ref, ctx, release } = await room(roster);
	await ref.start!(ctx);
	await until(ref.members!, (ms) => ms[0].status === "running", within("planning", ctx));
	await release();
	await k.reload();
	for (let i = 0; !calls[0].stops && i < 500; i++) await tick();
	assert.equal(calls[0].stops, 1);
	await k.holding(person, k.pi, thing, async (fresh, caller) => {
		assert.equal(fresh.status!.value, "done");
		assert.deepEqual(
			fresh.members!.value.map((m) => m.status),
			["stopped", "stopped", "stopped"],
		);
		await fresh.followUp!({ memberId: "dev", message: "now" }, caller);
		calls[0].reply(plan);
		calls[1].reply("new answer");
		await until(fresh.status!, (s) => s === "done", within("new run", caller));
		assert.equal(calls.length, 2);
		assert.equal(fresh.chat!.value.at(-1)?.text, "new answer");
	});
});

it("removing a running room cancels all its workers and tolerates late rejection", async (t) => {
	const { room, calls, wait, k } = await setup(t);
	const { thing, ref, ctx, release } = await room(roster);
	await ref.start!(ctx);
	calls[0].reply(plan);
	await wait(2);
	await release();
	await k.things.remove({ workspace: k.pi, thing }, context);
	for (let i = 0; !calls[2].stops && i < 500; i++) await tick();
	assert.deepEqual(
		calls.map((c) => c.stops),
		[0, 1, 1],
	);
	calls[1].reject(new Error("ended"));
	calls[2].reply("ended");
	await tick();
	assert.equal(calls.length, 3);
	assert.deepEqual(k.world.errors, []);
});

it("turn and reply ids remain unique even if several commits share a millisecond", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	t.mock.method(Date, "now", () => 1777777777000);
	for (let i = 0; i < 4; i++) {
		await ref.followUp!({ message: `message ${i}` }, ctx);
		calls[i].reply(`reply ${i}`);
		await done();
	}
	assert.equal(new Set(ref.chat!.value.map((e) => e.id)).size, 8);
});

it("a synchronous first preview is not erased by the running transition", async (t) => {
	const { room } = await setup(t);
	const { ref, ctx, done } = await room();
	let pending: ReturnType<typeof call> | undefined;
	setRunner((req, emit) => {
		pending = call(req, emit);
		pending.emit("first line");
		return pending;
	});
	await ref.start!(ctx);
	await tick();
	assert.equal(ref.members!.value[0].output, "first line");
	pending!.reply("end");
	await done();
	assert.equal(ref.members!.value[0].output, "end");
});

it("finishes after the submitting holder leaves and remains reusable", async (t) => {
	const { room, calls, k, person } = await setup(t);
	const { ref, ctx, release, thing } = await room();
	await ref.start!(ctx);
	await release();
	calls[0].reply("done while detached");
	await tick();
	await k.holding(person, k.pi, thing, async (fresh, caller) => {
		assert.equal(fresh.chat!.value.at(-1)?.text, "done while detached");
		assert.equal(fresh.status!.value, "done");
		await fresh.start!(caller);
		calls[1].reply("new");
		await until(fresh.status!, (s) => s === "done", within("second", caller));
	});
});

it("an unexpected failure reading a settled result cannot strand a running room", async (t) => {
	const { room } = await setup(t);
	const { ref, ctx, done } = await room();
	setRunner(broken);
	await ref.start!(ctx);
	await tick();
	assert.equal(ref.status!.value, "done");
	assert.notEqual(ref.members!.value[0].status, "running");
	setRunner((req) => {
		const next = call(req);
		next.reply("back");
		return next;
	});
	await ref.start!(ctx);
	await done();
	assert.equal(ref.members!.value[0].output, "back");
});

it("runs independent rooms with the same member ids concurrently; stopping half is local", async (t) => {
	const { room, calls, k } = await setup(t);
	const rooms = await Promise.all(Array.from({ length: 10 }, (_, i) => room(undefined, `room-${i}`)));
	await Promise.all(rooms.map(({ ref, ctx }) => ref.start!(ctx)));
	assert.equal(calls.length, rooms.length);
	const jobs = rooms.map(({ ref }) => calls.find((c) => c.req.cwd === ref.cwd!.value)!);
	await Promise.all(rooms.map(({ ref, ctx }, i) => (i % 2 ? ref.stop!(ctx) : Promise.resolve())));
	for (const [i, job] of jobs.entries()) {
		assert.equal(job.stops, i % 2);
		assert.equal(rooms[i].ref.status!.value, i % 2 ? "done" : "running");
		job.reply(`result-${i}`, { tokens: i + 10 });
	}
	await Promise.all(rooms.map((r) => r.done()));
	await tick();
	for (const [i, { ref }] of rooms.entries()) {
		assert.equal(ref.members!.value[0].status, i % 2 ? "stopped" : "done");
		assert.equal(ref.members!.value[0].output, i % 2 ? "" : `result-${i}`);
		assert.equal(ref.chat!.value[0].calls?.[0].tokens, i + 10);
		assert.equal(ref.chat!.value[0].calls?.[0].ok, !(i % 2));
	}
	assert.deepEqual(k.world.errors, []);
});

it("serializes overlapping patches without discarding fields or blocking a different room", async (t) => {
	const { room, calls } = await setup(t);
	const a = await room(undefined, "saved");
	const b = await room(undefined, "other");
	const writes = Array.from({ length: 20 }, (_, i) => a.ref.configure!({ task: `task ${i}` }, a.ctx));
	await Promise.all([...writes, a.ref.configure!({ cwd: "/new" }, a.ctx), b.ref.start!(b.ctx)]);
	assert.equal(a.ref.task!.value, "task 19");
	assert.equal(a.ref.cwd!.value, "/new");
	await a.ref.start!(a.ctx);
	assert.equal(calls[0].req.cwd, "/other");
	assert.equal(calls[1].req.cwd, "/new");
	assert.match(calls[1].req.prompt, /task 19/);
	for (const c of calls) c.reply("ok");
	await Promise.all([a.done(), b.done()]);
});

it("a just-admitted turn fences off roster removal even before running is visible", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, peer, done } = await room(roster, "one", true);
	await Promise.all([
		ref.followUp!({ message: "please", memberId: "dev" }, ctx),
		assert.rejects(peer.ref.configure!({ members: [] }, peer.ctx), invalid),
	]);
	assert.equal(calls[0].req.model, "dev");
	calls[0].reply("dev answer");
	await done();
	assert.equal(ref.members!.value[1].output, "dev answer");
});

it("failed validation bursts do not reserve the room or append phantom turns", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room([{ ...member("card"), harness: "" }]);
	await Promise.all(
		Array.from({ length: 32 }, (_, i) =>
			assert.rejects(
				i % 4 === 0
					? ref.start!(ctx)
					: ref.followUp!({ message: i % 4 === 1 ? "  " : "go", memberId: i % 4 === 2 ? "card" : "" }, ctx),
				invalid,
			),
		),
	);
	assert.equal(calls.length, 0);
	assert.equal(ref.chat!.value.length, 0);
	await ref.configure!({ members: [member("dev")] }, ctx);
	await ref.start!(ctx);
	calls[0].reply("ready");
	await done();
	assert.equal(ref.chat!.value.length, 2);
});

for (const [stage, index] of Object.entries({ plan: 0, workers: 2, review: 3, ask: 4, final: 5 })) {
	it(`stop during ${stage} prevents later orchestration phases and cannot cancel a replacement run`, async (t) => {
		const { room, calls, wait } = await setup(t);
		const { ref, ctx, peer, done } = await room(roster, "one", true);
		await ref.followUp!({ message: "collaborate" }, ctx);
		const script = [plan, "partial", "checked", ask, "evidence", final];
		for (let i = 0; i < index; i++) {
			(await wait(i)).reply(script[i]);
			if (i === 1)
				await until(ref.chat!, (es) => es.some((e) => e.text === "partial"), within("one worker done", ctx));
		}
		const pending = await wait(index);
		const count = index + 1;
		assert.equal(pending.req.phase ?? "work", ["ask", "workers"].includes(stage) ? "work" : stage);
		await peer.ref.stop!(peer.ctx);
		assert.equal(pending.stops, 1);
		assert.ok(calls.slice(0, -1).every((c) => !c.stops));
		assert.ok(!ref.members!.value.some((m) => m.status === "queued" || m.status === "running"));
		await ref.followUp!({ message: "replacement", memberId: "dev" }, ctx);
		pending.reply(script[index]);
		await tick();
		assert.equal(calls.length, count + 1);
		await assert.rejects(peer.ref.start!(peer.ctx), invalid);
		assert.equal(calls[count].stops, 0);
		calls[count].reply("clean");
		await done();
		const chat = ref.chat!.value;
		assert.equal(chat.at(-1)?.text, "clean");
		assert.equal(chat.at(-2)?.calls?.length, 1);
		assert.equal(chat[0].calls?.length, count);
		assert.equal(chat[0].calls?.at(-1)?.ok, false);
		assert.ok(!chat.some((e) => e.kind === "summary"));
	});
}

it("restarts repeatedly, then meters reverse-order closes against their original turns exactly once", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	t.mock.method(Date, "now", () => 1777777777000);
	for (let i = 0; i < 16; i++) {
		await ref.followUp!({ message: `step ${i}` }, ctx);
		await ref.stop!(ctx);
	}
	await ref.start!(ctx);
	for (let i = 15; i >= 0; i--) {
		calls[i].reply("stale", { tokens: i + 1 });
		calls[i].emit("stale");
		calls[i].reply("twice");
	}
	calls[16].reply("current", { tokens: 17 });
	await done();
	const users = ref.chat!.value.filter((e) => e.kind === "user");
	assert.equal(users.length, 17);
	for (const [i, e] of users.entries()) {
		assert.equal(e.calls?.length, 1);
		assert.equal(e.calls[0].tokens, i + 1);
		assert.equal(e.calls[0].ok, i === 16);
	}
	assert.equal(ref.members!.value[0].output, "current");
	assert.equal(ref.members!.value[0].tokens, 153);
	assert.equal(ref.chat!.value.at(-1)?.text, "current");
});

it("late billing from a replaced model does not overwrite the new card's accumulated usage", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	await ref.start!(ctx);
	await ref.stop!(ctx);
	await ref.configure!({ members: [{ ...member("first"), model: "replacement" }] }, ctx);
	await ref.start!(ctx);
	calls[1].reply("current");
	await done();
	calls[0].reply("late", { tokens: 999 });
	await tick();
	assert.equal(ref.members!.value[0].output, "current");
	assert.equal(ref.members!.value[0].tokens, 7);
	assert.equal(ref.chat!.value[0].calls?.[0].tokens, 999);
	assert.equal(ref.chat!.value.at(-1)?.text, "current");
});

it("worker fanout commits all concurrent costs and results before a single review", async (t) => {
	const { room, calls, wait } = await setup(t);
	const workers = Array.from({ length: 12 }, (_, i) => member(`w${i}`));
	const { ref, ctx, done } = await room([member("host"), ...workers]);
	await ref.start!(ctx);
	calls[0].reply(JSON.stringify({ assignments: workers.map((m) => ({ member: m.id, task: `task ${m.id}` })) }));
	await wait(12);
	for (const c of calls.slice(1).reverse()) {
		for (let i = 0; i < 32; i++) c.emit(`progress ${i}`);
		c.reply(`report ${c.req.model}!`);
	}
	const review = await wait(13);
	assert.equal(review.req.phase, "review");
	for (const w of workers) assert.ok(review.req.prompt.includes(`report ${w.id}!`));
	review.reply(final);
	await done();
	assert.equal(calls.length, 14);
	assert.equal(ref.chat!.value[0].calls?.length, 14);
	assert.equal(ref.chat!.value.filter((e) => e.kind === "member").length, 12);
	assert.equal(ref.chat!.value.at(-1)?.text, "finished");
	assert.equal(ref.members!.value[0].tokens, 14);
	for (const w of ref.members!.value.slice(1)) {
		assert.equal(w.tokens, 7);
		assert.equal(w.output, `report ${w.id}!`);
	}
});

for (const failure of ["throw", "reject", "error result"]) {
	it(`a runner ${failure} is contained and frees the room for a retry`, async (t) => {
		const { room } = await setup(t);
		const { ref, ctx, done } = await room();
		let retries = 0;
		setRunner((req, emit) => {
			const job = call(req, emit);
			if (retries++) job.reply("retry");
			else if (failure === "throw") throw new Error("failed");
			else if (failure === "reject") job.reject(new Error("failed"));
			else job.reply("", { ok: false, error: "failed" });
			return job;
		});
		await ref.start!(ctx);
		await done();
		assert.equal(ref.members!.value[0].status, "failed");
		assert.match(ref.chat!.value.at(-1)!.text, /failed/);
		await ref.followUp!({ message: "try again" }, ctx);
		await done();
		assert.equal(ref.members!.value[0].status, "done");
		assert.equal(ref.members!.value[0].error, "");
		assert.equal(ref.chat!.value.at(-1)?.text, "retry");
	});
}

it("a failed public retry never presents the previous answer as its output", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	await ref.start!(ctx);
	calls[0].reply("old answer");
	await done();
	setRunner(() => {
		throw new Error("startup failed");
	});
	await ref.followUp!({ message: "new question" }, ctx);
	await done();
	assert.equal(ref.members!.value[0].status, "failed");
	assert.equal(ref.members!.value[0].output, "");
	assert.equal(ref.members!.value[0].tokens, 7);
	assert.equal(ref.chat!.value[1].text, "old answer");
});

it("stopping a public follow-up immediately after admission stops the active card, not the previous answer", async (t) => {
	const { room, calls } = await setup(t);
	const { ref, ctx, done } = await room();
	await ref.start!(ctx);
	calls[0].reply("old answer");
	await done();
	await ref.followUp!({ message: "new question" }, ctx);
	await ref.stop!(ctx);
	assert.equal(calls[1].stops, 1);
	assert.equal(ref.members!.value[0].status, "stopped");
	assert.equal(ref.chat!.value[1].text, "old answer");
});

it("a broken worker result cancels outstanding siblings and does not poison a subsequent direct reply", async (t) => {
	const { room } = await setup(t);
	const { ref, ctx, done } = await room(roster);
	let sibling: ReturnType<typeof call> | undefined;
	setRunner((req) => {
		const job = call(req);
		if (req.phase === "plan") job.reply(plan);
		else if (req.model === "dev") return broken(req);
		else sibling = job;
		return job;
	});
	await ref.start!(ctx);
	await done();
	assert.equal(sibling!.stops, 1);
	assert.ok(ref.members!.value.every((m) => m.status !== "running" && m.status !== "queued"));
	const old = sibling!;
	await ref.followUp!({ message: "retry", memberId: "qa" }, ctx);
	old.reply("ghost");
	sibling!.reply("fresh");
	await done();
	assert.equal(ref.chat!.value.at(-1)?.text, "fresh");
	assert.equal(ref.members!.value[2].output, "fresh");
});
it("publishes typed activity without adding a model call; closes the stream on completion", async (t) => {
	const { room } = await setup(t);
	const { ref, ctx, done } = await room();
	const job = call({ harness: "pi", cwd: "/mock", prompt: "P" });
	let signal: ((kind: "search" | "think" | "read") => void) | undefined;
	setRunner((_req, _preview, activity) => {
		signal = activity;
		return job;
	});
	await ref.start!(ctx);
	signal?.("search");
	await until(ref.members!, (m) => m[0].activity?.kind === "search", within("search event", ctx));
	assert.equal(ref.members!.value[0].activity?.tools, 1);
	const epoch = ref.members!.value[0].activity?.since;
	signal?.("think");
	signal?.("read");
	await until(ref.members!, (m) => m[0].activity?.kind === "read", within("coalesced read", ctx));
	assert.equal(ref.members!.value[0].activity?.tools, 2);
	assert.equal(ref.members!.value[0].activity?.since, epoch);
	job.reply("ok");
	await done();
	signal?.("think");
	await tick();
	assert.equal(ref.members!.value[0].activity, undefined);
	assert.equal(ref.chat!.value[0].calls?.length, 1);
});
