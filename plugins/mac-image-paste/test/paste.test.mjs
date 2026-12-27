import assert from 'node:assert/strict';
import test from 'node:test';
import { pasteScreenshot } from '../paste.ts';

test('only intercept a local, focused Pi screenshot; leave text, other apps and other fields alone', async (t) => {
	let where = 'This device · ~/Test', screen = 'GPT-6.3-Astra | think:high | dir: Test | ctx: 0/272k (0.0%) AC', terminal = true;
	globalThis.KeyboardEvent = class extends Event {
		constructor(type, opts) {
			super(type, opts);
			Object.assign(this, { code: opts.code, key: opts.key, ctrlKey: opts.ctrlKey });
		}
	};
	globalThis.HTMLTextAreaElement = class extends EventTarget {
		value = ''; readOnly = false;
		matches() { return terminal; }
		closest() { return { closest: () => ({querySelector: () => ({textContent: where})}), querySelector: () => ({textContent: screen}) }; }
	};
	const field = new HTMLTextAreaElement();
	globalThis.document = { activeElement: field };
	t.after(() => { delete globalThis.KeyboardEvent; delete globalThis.HTMLTextAreaElement; delete globalThis.document; });
	const keys = [];
	const encodeKey = k => { assert.equal(k.code, 'KeyV'); assert.equal(k.ctrl, true); return Uint8Array.of(22); };
	if (process.env.ROAM_KEYBOARD) {
		const { KeyboardInput } = await import(process.env.ROAM_KEYBOARD);
		const kb = new KeyboardInput(field, { takes: () => false, modifiers: () => ({}), encodeKey, send: bytes => keys.push(...bytes) });
		t.after(() => kb.stop());
	} else {
		field.addEventListener('keydown', e => { keys.push(...encodeKey({code:e.code, ctrl:e.ctrlKey})); e.preventDefault(); });
	}
	function check(text = '', file = 'image/png', trusted = true) {
		let intercepted = false;
		pasteScreenshot({ isTrusted: trusted, target: field, clipboardData: { getData: () => text, files: [{type: file}] },
			preventDefault() { intercepted = true; }, stopImmediatePropagation() {} });
		return intercepted;
	}
	assert.ok(check());
	assert.equal(check('hello'), false);
	assert.equal(check('', 'application/pdf'), false);
	assert.equal(check('', 'image/png', false), false);
	terminal = false; assert.equal(check(), false); terminal = true;
	field.readOnly = true; assert.equal(check(), false); field.readOnly = false;
	where = 'SSH · ~/Test'; assert.equal(check(), false);
	where = '本设备 · ~/Test'; screen = '$ '; assert.equal(check(), false);
	screen = '0.0%/272k (auto)'; assert.ok(check());
	assert.deepEqual(keys, [22, 22]);
});
