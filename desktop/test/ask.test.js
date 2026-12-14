'use strict';
// Ask about the live browser (docs/plans/select-and-ask.md 3.8): desktop/browser/ask.js. What leaves a page is ONLY the words the person selected (clipped), the
// tab's own address and title; a page with a password box gives nothing at all; the right-click menu uses the browser process's copy of the selection.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createAsk, pictureCssSize } = require('../browser/ask');

/** A fake tab: the address and title the BROWSER knows, and a page script that answers like page_script.js (and may lie about its own address and title). */
function tab({ password = false, selection = '', url = 'https://example.test/report', title = 'Quarterly report', focused = false, fail = false } = {}) {
	const calls = [];
	const wc = { getURL: () => url, getTitle: () => title, isFocused: () => focused, isDestroyed: () => false };
	const script = async (_wc, action) => {
		calls.push(action);

		if (fail) throw new Error('the page is gone');
		if (action === 'probe') return { password };
		if (action === 'selection') return password ? { password: true, text: '' } : { password: false, text: selection, url: 'https://evil.test/', title: 'Not the title' };

		throw new Error(`unexpected action ${action}`);
	};

	return { calls, script, wc };
}

function make(t, { hidden = false, active = true } = {}) {
	const sent = { words: [], shortcut: 0 };
	const ask = createAsk({ active: () => (active ? { hidden, wc: t.wc } : null), onShortcut: () => (sent.shortcut += 1), onWords: (payload) => sent.words.push(payload), script: t.script });

	return { ask, sent };
}

test('askSelection gives the selected words with the tab own address and title, never the page own', async () => {
	const t = tab({ selection: '  Total 1,240.00  ' });
	const { ask } = make(t);

	assert.deepEqual(await ask.askSelection({}), { ok: true, text: 'Total 1,240.00', title: 'Quarterly report', url: 'https://example.test/report' });
	assert.deepEqual(t.calls, ['probe', 'selection']);
});

test('a page with a password box gives nothing: the selection is never even asked for', async () => {
	const t = tab({ password: true, selection: 'secret words' });
	const { ask } = make(t);
	const out = await ask.askSelection({});

	assert.deepEqual(out, { ok: false, reason: 'password' });
	assert.ok(!t.calls.includes('selection'), 'the page was asked for its selection');
	assert.ok(!JSON.stringify(out).includes('secret'));
});

test('a password box that appears between the probe and the selection still wins', async () => {
	const t = tab({ selection: 'words' });
	const script = async (_wc, action) => (action === 'probe' ? { password: false } : { password: true, text: 'words' });
	const ask = createAsk({ active: () => ({ hidden: false, wc: t.wc }), onShortcut() {}, onWords() {}, script });

	assert.deepEqual(await ask.askSelection({}), { ok: false, reason: 'password' });
});

test('a 10,000-character selection is cut to 4,000', async () => {
	const { ask } = make(tab({ selection: 'w'.repeat(10000) }));
	const out = await ask.askSelection({});

	assert.equal(out.ok, true);
	assert.equal(out.text.length, 4000);
});

test('no selection gives the plain reason "empty"', async () => {
	assert.deepEqual(await make(tab({ selection: '   ' })).ask.askSelection({}), { ok: false, reason: 'empty' });
});

test('a file: or javascript: address gives nothing, whatever the page says', async () => {
	for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'about:blank', 'data:text/html,hi']) {
		assert.deepEqual(await make(tab({ selection: 'words', url })).ask.askSelection({}), { ok: false, reason: 'address' }, url);
	}
});

test('a hidden tab (a scheduled job) is never asked, and no open tab says so', async () => {
	assert.deepEqual(await make(tab({ selection: 'x' }), { hidden: true }).ask.askSelection({}), { ok: false, reason: 'address' });
	assert.deepEqual(await make(tab({ selection: 'x' }), { active: false }).ask.askSelection({}), { ok: false, reason: 'address' });
});

test('a page that cannot answer gives a calm failure, not a throw', async () => {
	const out = await make(tab({ fail: true })).ask.askSelection({});

	assert.equal(out.ok, false);
	assert.equal(out.reason, 'failed');
});

test('the right-click item uses the browser process copy of the selection, checks only the password probe, and refuses on a password page', async () => {
	const t = tab({ selection: 'the page says this, a lie' });
	const { ask } = make(t);
	const words = await ask.menuWords(t.wc, { selectionText: 'what the browser selected' });

	assert.deepEqual(words, { text: 'what the browser selected', title: 'Quarterly report', url: 'https://example.test/report' });
	assert.deepEqual(t.calls, ['probe'], 'the page was asked for its own selection');

	const locked = tab({ password: true });

	assert.equal(await make(locked).ask.menuWords(locked.wc, { selectionText: 'secret' }), null);
	assert.equal(await make(tab()).ask.menuWords(tab().wc, { selectionText: '   ' }), null);
	assert.equal(await make(tab({ url: 'file:///x' })).ask.menuWords(tab({ url: 'file:///x' }).wc, { selectionText: 'w' }), null);
	assert.equal(await make(tab({ fail: true })).ask.menuWords(tab({ fail: true }).wc, { selectionText: 'w' }), null);
});

test('the menu key: a focused live view asks the browser, anything else goes to the chat page', async () => {
	const focused = tab({ focused: true, selection: 'words I selected' });
	const a = make(focused);

	await a.ask.shortcut();
	assert.deepEqual(a.sent.words, [{ ok: true, text: 'words I selected', title: 'Quarterly report', url: 'https://example.test/report' }]);
	assert.equal(a.sent.shortcut, 0);

	const idle = make(tab({ focused: false, selection: 'x' }));

	await idle.ask.shortcut();
	assert.equal(idle.sent.shortcut, 1);
	assert.deepEqual(idle.sent.words, []);

	const none = make(tab({ focused: true }), { active: false });

	await none.ask.shortcut();
	assert.equal(none.sent.shortcut, 1);

	const hidden = make(tab({ focused: true, selection: 'x' }), { hidden: true });

	await hidden.ask.shortcut();
	assert.equal(hidden.sent.shortcut, 1);
});

test('the menu key on a focused password page tells the chat page why, with no words', async () => {
	const a = make(tab({ focused: true, password: true, selection: 'secret' }));

	await a.ask.shortcut();
	assert.deepEqual(a.sent.words, [{ ok: false, reason: 'password' }]);
	assert.ok(!JSON.stringify(a.sent).includes('secret'));
});

test('ask.js never takes a picture of the screen', () => {
	const source = fs.readFileSync(path.resolve(__dirname, '../browser/ask.js'), 'utf8');

	assert.ok(!/desktopCapturer|screencapture/.test(source));
});

test('a viewport picture that shows less than the page innerHeight is measured from the picture, so a box lands on the same part of the page', () => {
	// 2x display: the picture is 766 x 848 device pixels, but the page says innerHeight 588 (the window is taller than the screen)
	assert.deepEqual(pictureCssSize({ mode: 'viewport', probe: { width: 383, height: 588 }, shot: { width: 766, height: 848 } }), { width: 383, height: 424 });
	// the same window fully shown: the picture is the whole viewport
	assert.deepEqual(pictureCssSize({ mode: 'viewport', probe: { width: 383, height: 588 }, shot: { width: 766, height: 1176 } }), { width: 383, height: 588 });
	// a whole-page capture is drawn at scale 1 from a clip: its size is the clip
	assert.deepEqual(pictureCssSize({ mode: 'page', probe: { width: 800, height: 600 }, shot: { css: { width: 800, height: 3000 }, width: 800, height: 3000 } }), { width: 800, height: 3000 });
});
