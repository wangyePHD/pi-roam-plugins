import assert from "node:assert/strict";
import { it } from "node:test";
import { formatPeers, peerContext, referenceRequest } from "../evidence-routing.ts";

it("deduplicates only exact copies, preserving assignment-specific constraints and every user requirement", () => {
	for (let n = 1; n <= 200; n++) {
		const request = `${"完整输入$&".repeat(n)}，尾部约束${n}`;
		const task = `前置${n} ${request} 后置${n} ${request}`;
		const reduced = referenceRequest(task, request);
		assert.equal(
			reduced.replaceAll("〔同用户最新需求〕", () => request),
			task,
		);
		assert.equal(referenceRequest(`${task}only`, `${request}!`), `${task}only`);
	}
});
it("large teams route named, quoted and contradictory evidence without quadratic default broadcast", () => {
	for (let n = 4; n <= 32; n++) {
		const peers = Array.from({ length: n }, (_, i) => ({
			member: { id: `mem-${i}`, role: `审阅${i}` },
			text: `结果「版本_${i}」`,
		}));
		const select = (q: string) =>
			peerContext(
				peers,
				q,
				peers.map((p) => p.member),
			);
		assert.equal(select("独立复核这个数字").length, 0);
		assert.equal(select("对照所有成员").length, n);
		for (let i = 0; i < n; i++) {
			assert.deepEqual(select(`核验 #${i + 1} 的结果`), [peers[i]]);
			assert.deepEqual(select(`核验「版本_${i}」`), [peers[i]]);
		}
		peers[n - 1].text = "发现矛盾和反例";
		assert.ok(select("核对 #1").includes(peers[n - 1]));
		const text = formatPeers(
			peers.map((p) => ({ ...p, text: "相同的长报告" })),
			(p) => p.member.role,
			(s) => s,
		);
		assert.equal(text.split("相同的长报告").length, 2);
		assert.ok(text.includes(`审阅${n - 1}`));
	}
});
