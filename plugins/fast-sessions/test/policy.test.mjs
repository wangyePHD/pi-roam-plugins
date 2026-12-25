import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { listen } from "../intent.ts";
import { budget, lifetime, prune, touch } from "../policy.ts";

test("LRU, speculation, expiry, permission loss and foreground exclusion", () => {
	let list = [];
	for (const id of "abcadb") list = touch(list, id, 0);
	assert.deepEqual(
		list.map((v) => v.id),
		["b", "d", "a"],
	);
	assert.equal(touch(list, "d", 500, true), list);
	list = touch(touch(list, "e", 5, true), "f", 10, true);
	assert.deepEqual(
		list.map((v) => v.id),
		["f", "b", "d", "a"],
	);
	assert.deepEqual(
		prune(list, 5010, "b", new Set(["a", "b", "f"])).map((v) => v.id),
		["a"],
	);
	assert.deepEqual(prune(list, lifetime), []);
});
test("sliding intent budget", () => {
	const allow = budget();
	assert.deepEqual(
		[..."aabcd"].map((id) => allow(id, 0)),
		[true, false, true, true, false],
	);
	assert.equal(allow("d", 30000), true);
});
test("sidebar and stock links: focus, cancel, cleanup, no navigation or editor replacement", async () => {
	const dom = new JSDOM(
		`<nav data-coding-rail><div data-sidebar-session="a"><a href="#a" data-coding-row="a">A</a></div><div data-coding-item-of="session"><a href="#b" data-coding-row="b">B</a></div></nav><textarea>draft</textarea>`,
		{ pretendToBeVisual: true },
	);
	const { document, Node, Element } = dom.window;
	Object.assign(globalThis, { document, Node, Element });
	const ids = [];
	const stop = listen((id) => ids.push(id));
	try {
		const [a, b] = document.links;
		const editor = document.querySelector("textarea");
		editor.scrollTop = 42;
		a.parentElement.setAttribute("data-bulk-active", "");
		a.focus();
		await wait(130);
		a.parentElement.removeAttribute("data-bulk-active");
		b.parentElement.setAttribute("data-lifted", "");
		b.focus();
		await wait(130);
		b.parentElement.removeAttribute("data-lifted");
		assert.deepEqual(ids, []);
		a.focus();
		b.focus();
		await wait(130);
		a.focus();
		await wait(130);
		stop();
		b.focus();
		await wait(130);
		assert.deepEqual(ids, ["b", "a"]);
		assert.equal(document.activeElement, b);
		assert.equal(editor.value, "draft");
		assert.equal(editor.scrollTop, 42);
		assert.equal(document.location.hash, "");
	} finally {
		stop();
		dom.window.close();
		for (const key of ["document", "Node", "Element"]) delete globalThis[key];
	}
});
test("new push only: restore anchor once, defer to native, input, unread, and other conversations", async () => {
	const { ScrollMarks, railScroll } = await import("../scroll.ts");
	const dom = new JSDOM(
		'<nav data-coding-rail><div data-sidebar-session="a"><a data-coding-row="a" href="/a">A</a></div></nav><div data-coding-session="a"><div data-transcript-scroller><div data-row-key="x" data-scroll-anchor="entry:11"></div></div></div>',
		{ url: "https://test.invalid", pretendToBeVisual: true },
	);
	const { document, Element, MutationObserver } = dom.window;
	const nav = new dom.window.EventTarget();
	Object.assign(globalThis, { document, Element, MutationObserver, window: { navigation: nav } });
	const el = document.querySelector("[data-transcript-scroller]");
	const row = el.firstElementChild;
	Object.defineProperties(el, { clientHeight: { value: 200 }, scrollHeight: { value: 1000 } });
	el.getBoundingClientRect = () => ({ top: 10, bottom: 210 });
	row.getBoundingClientRect = () => ({ top: 110 - el.scrollTop, bottom: 210 - el.scrollTop });
	const marks = new ScrollMarks();
	const chat = { session: "a", conversation: "1", answered: 25 };
	let current;
	const observer = railScroll(marks, () => current);
	function go(type, interrupt) {
		current = undefined;
		const link = document.links[0];
		link.onclick = (e) => e.preventDefault();
		link.click();
		nav.currentEntry = { id: "test", url: link.href };
		nav.dispatchEvent(Object.assign(new dom.window.Event("currententrychange"), { navigationType: type }));
		if (interrupt) document.dispatchEvent(new dom.window.Event("wheel"));
		current = chat;
		observer.attempt();
	}
	try {
		el.scrollTop = 120;
		for (let i = 0; i < 40; i++) marks.take({ ...chat, conversation: String(i) });
		marks.take(chat);
		assert.equal(marks.saved.size, 32);
		el.scrollTop = 800;
		marks.put({ ...chat, conversation: "other" });
		marks.put({ ...chat, answered: 26 });
		assert.equal(el.scrollTop, 800);
		go("traverse");
		go("push", true);
		assert.equal(el.scrollTop, 800);
		el.dataset.restoring = "";
		go("push");
		delete el.dataset.restoring;
		observer.attempt();
		assert.equal(el.scrollTop, 800);
		row.dataset.revealEntry = "11";
		go("push");
		delete row.dataset.revealEntry;
		assert.equal(el.scrollTop, 800);
		document.links[0].innerHTML = '<i data-session-mark="unread"></i>';
		go("push");
		assert.equal(el.scrollTop, 800);
		document.links[0].textContent = "A";
		go("push");
		assert.equal(el.scrollTop, 120);
		el.scrollTop = 800;
		observer.attempt();
		assert.equal(el.scrollTop, 800);
	} finally {
		observer.close();
		dom.window.close();
		for (const name of ["document", "Element", "MutationObserver", "window"]) delete globalThis[name];
	}
});
