import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Event } from "../protocol.ts";
import { Rpc } from "../rpc.ts";

function fixture(t: TestContext, code: string, bin = process.execPath) {
	const cwd = mkdtempSync(join(tmpdir(), "rpc-"));
	const events: Event[] = [];
	const exits: string[] = [];
	const rpc = new Rpc({
		bin,
		cwd,
		env: { HOME: cwd, TMPDIR: cwd },
		args: [
			"--input-type=commonjs",
			"-e",
			String.raw`
 const send=e=>process.stdout.write(JSON.stringify(e)+'\n');
 const reply=(id,data)=>send({type:'response',id,success:true,data});
 const listen=f=>require('node:readline').createInterface({input:process.stdin}).on('line',s=>f(JSON.parse(s)));
 ${code}`,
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

test("split UTF-8, noise, stderr pressure, concurrent replies and cancellation", async (t) => {
	const { rpc, events } = fixture(
		t,
		String.raw`
 process.stderr.write('x'.repeat(1024*1024));
 const b=Buffer.from('junk\nnull\n{"type":"ping","value":"汉"}\r\n');
 process.stdout.write(b.subarray(0,-5));
 let first;
 setTimeout(()=>{
 process.stdout.write(b.subarray(-5));
 listen(e=>{
 if(e.type==='first') first=e.id;
 if(e.type==='second'){reply(e.id,e.value);send({type:'extension_ui_request',method:'confirm',id:'dialog'});}
 if(e.type==='extension_ui_response')reply(first,e);
 if(e.type==='fail')send({type:'response',id:e.id,success:false,error:'denied'});
 });},10);`,
	);
	const [a, b] = await Promise.all([
		rpc.request("first"),
		rpc.request("second", { id: "other", type: "other", value: 5 }),
	]);
	assert.deepEqual(a.data, { type: "extension_ui_response", id: "dialog", cancelled: true });
	assert.equal(b.data, 5);
	assert.equal(b.success, true);
	assert.equal(events[0].value, "汉");
	await assert.rejects(rpc.request("fail"), /denied/);
	await assert.rejects(rpc.request("silent", {}, 25), /timeout/);
});

test("oversize unterminated record fails pending calls", async (t) => {
	const { rpc } = fixture(t, `process.stdout.write('x'.repeat(17*1024*1024))`);
	await assert.rejects(rpc.request("wait"), /too long/);
});

test("spawn failure has no group", async (t) => {
	const { rpc, exits } = fixture(t, "", "./missing");
	await assert.rejects(rpc.request("wait"));
	await rpc.close();
	assert.equal(rpc.pid, undefined);
	assert.equal(exits.length, 1);
});

for (const crash of [true, false])
	test(`group cleanup (crash=${crash})`, async (t) => {
		const { rpc, exits } = fixture(
			t,
			`
 const sub=require('node:child_process').spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000);console.log('ready')"]);
 const ready=new Promise(r=>sub.stdout.once('data',r));
 listen(async e=>{await ready;if(e.type==='pid')reply(e.id,sub.pid);if(e.type==='die')process.exit(1);});`,
		);
		const { data } = await rpc.request("pid");
		assert.equal(typeof data, "number");
		const pending = assert.rejects(rpc.request(crash ? "die" : "hang"));
		if (!crash) await rpc.close();
		await pending;
		await rpc.close();
		assert.equal(exits.length, 1);
		assert.throws(() => process.kill(Number(data), 0), { code: "ESRCH" });
		await assert.rejects(rpc.request("late"), /closed/);
	});
