import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Event } from "../protocol.ts";
import { Rpc } from "../rpc.ts";

function peer(t: TestContext, script: string) {
	const cwd = mkdtempSync(join(tmpdir(), "qa6-"));
	const events: Event[] = [];
	const exits: string[] = [];
	const rpc = new Rpc({
		bin: process.execPath,
		cwd,
		env: { HOME: cwd, TMPDIR: cwd },
		args: [
			"--input-type=commonjs",
			"-e",
			String.raw`
 const line=e=>JSON.stringify(e)+'\n';
 const send=e=>process.stdout.write(line(e));
 const ok=(id,data)=>({type:'response',id,success:true,data});
 const input=require('node:readline').createInterface({input:process.stdin});
 const on=f=>input.on('line',s=>f(JSON.parse(s)));
 ${script}`,
		],
		onEvent: (e) => events.push(e),
		onExit: (r) => exits.push(r),
	});
	t.after(async () => {
		await rpc.close();
		rmSync(cwd, { recursive: true, force: true });
	});
	return { rpc, events, exits };
}

test("qa6: 512 reverse replies, fragmented UTF-8 and duplicate IDs", async (t) => {
	const { rpc, events } = peer(
		t,
		String.raw`
 const batch=[];
 on(q=>{
 batch.push(q);
 if(batch.length!==512)return;
 const frames=batch.reverse().map(({id,n})=>line(ok(id,n+'🛰\u2028尾'))+line(ok(id,'duplicate'))).join('');
 const buf=Buffer.from(frames);
 const cut=buf.indexOf('🛰');
 let i=cut+1;
 process.stdout.write(buf.subarray(0,i));
 const timer=setInterval(()=>{
 process.stdout.write(buf.subarray(i,i+1));
 if(++i===cut+4){clearInterval(timer);process.stdout.write(buf.subarray(i));}
 },10);
 });`,
	);
	const answers = await Promise.all(Array.from({ length: 512 }, (_, n) => rpc.request("batch", { n }, 5000)));
	answers.forEach(({ data }, n) => {
		assert.equal(data, `${n}🛰\u2028尾`);
	});
	assert.deepEqual(events, []);
});

test("qa6: 16 MiB JSON payload boundary is measured in bytes excluding LF", async (t) => {
	const { rpc, exits } = peer(
		t,
		`
 on(({id,extra})=>{
 const size=16*1024*1024+extra-Buffer.byteLength(JSON.stringify(ok(id,'')));
 send(ok(id,'界'.repeat(Math.floor(size/3))+'x'.repeat(size%3)));
 });`,
	);
	const msg = await rpc.request("large", { extra: 0 }, 8000);
	assert.equal(Buffer.byteLength(JSON.stringify(msg)), 16 * 1024 * 1024);
	await assert.rejects(rpc.request("large", { extra: 1 }, 8000), /line too long/);
	await rpc.close();
	assert.equal(exits.length, 1);
});

test("qa6: late success and wrong ID type cannot settle a live request", async (t) => {
	const { rpc, events, exits } = peer(
		t,
		`
 let stale;
 on(({type,id})=>{
 if(type==='hold'){stale=id;return;}
 send(ok(stale,'late'));send(ok(Number(id),'wrong'));send(ok(id,'live'));
 });`,
	);
	await assert.rejects(rpc.request("hold", {}, 40), /timeout: hold/);
	assert.equal((await rpc.request("next", {}, 3000)).data, "live");
	assert.deepEqual(events, []);
	assert.deepEqual(exits, []);
});

test("qa6: cancel all dialog types, never answer notifications, even with overlapping request ID", async (t) => {
	const { rpc, events } = peer(
		t,
		`
 const seen=[];let target;
 on(q=>{
 if(q.type==='ask'){
 target=q.id;
 for(const method of ['notify','confirm','setStatus','input','select','editor'])send({type:'extension_ui_request',method,id:method==='confirm'?target:method});
 }else if(q.type==='audit')send(ok(q.id,seen));
 else {seen.push(q);if(q.id==='editor')send(ok(target,true));}
 });`,
	);
	const answer = await rpc.request("ask", {}, 3000);
	assert.equal(answer.data, true);
	assert.deepEqual(
		(await rpc.request("audit", {}, 3000)).data,
		[answer.id, "input", "select", "editor"].map((id) => ({ type: "extension_ui_response", id, cancelled: true })),
	);
	assert.deepEqual(
		events.map((e) => e.method),
		["notify", "confirm", "setStatus", "input", "select", "editor"],
	);
});

test("qa6: SIGKILL with inherited pipes rejects every waiter and reaps detached group", async (t) => {
	const { rpc, exits } = peer(
		t,
		`
 const sub=require('node:child_process').spawn(process.execPath,['-e',
 "process.on('SIGTERM',()=>{});setTimeout(()=>process.exit(2),12000);process.send('ready')"],{stdio:['ignore','inherit','inherit','ipc']});
 const ready=new Promise(resolve=>sub.once('message',resolve));
 on(async q=>{
 if(q.type==='pid'){await ready;send(ok(q.id,sub.pid));}
 if(q.type==='crash')process.kill(process.pid,'SIGKILL');
 });`,
	);
	const { data } = await rpc.request("pid", {}, 3000);
	assert.ok(typeof data === "number" && data > 1);
	const pid = rpc.pid;
	assert.ok(pid && pid > 1);
	const results = await Promise.allSettled(
		Array.from({ length: 64 }, (_, i) => rpc.request(i === 63 ? "crash" : "hold", {}, 4000)),
	);
	await Promise.all([rpc.close(), rpc.close()]);
	assert.deepEqual(exits, ["RPC exited: SIGKILL"]);
	for (const result of results) {
		assert.equal(result.status, "rejected");
		assert.equal(result.reason.message, exits[0]);
	}
	for (const id of [pid, data, -pid]) assert.throws(() => process.kill(id, 0), { code: "ESRCH" });
	await assert.rejects(rpc.request("after"), /closed/);
});
