import assert from "node:assert/strict";
import { test } from "node:test";
import { extract, unsafe } from "../extract.ts";

for (const value of [
	"ＰＡＳＳＷＯＲＤ＝demo",
	"a＠example．org",
	"１２３４５６７８９０１",
	"https://demo:demo@example.org",
	"私钥：\ndemo",
	"abc\u202edef",
	"abc\u0000def",
	"abc\ud800def",
	"abc\u200ddef",
	"密\u3000码：demo",
	"pass\nword=demo",
	"密碼：demo",
	"١٢٣٤٥٦٧٨٩٠١",
]) {
	test(`整条拒绝 ${JSON.stringify(value)}`, () => {
		const input = `我喜欢中文。约定：${value}`;
		assert.deepEqual(extract(input), []);
		assert.equal(unsafe(input), true);
	});
}

test("合法代理对与制表符不误杀", () => {
	assert.deepEqual(extract("我喜欢\t🌙"), [{ scope: "project", text: "我喜欢 🌙" }]);
});
