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

test('the pin item runs the same password probe and refuses on a password page (C-362)', async () => {
	const t = tab();
	const { ask } = make(t);
	const words = await ask.pinWords(t.wc, { selectionText: 'a few words' });

	assert.deepEqual(words, { text: 'a few words', title: 'Quarterly report', url: 'https://example.test/report' });
	assert.deepEqual(t.calls, ['probe']);

	const locked = tab({ password: true });

	assert.equal(await make(locked).ask.pinWords(locked.wc, { selectionText: 'secret' }), null);
	assert.equal(await make(tab({ fail: true })).ask.pinWords(tab({ fail: true }).wc, { selectionText: 'w' }), null, 'a page that does not answer gives nothing');
	assert.equal(await make(tab()).ask.pinWords(tab().wc, { selectionText: '   ' }), null);
});

test('the right-click item uses the browser process copy of the selection, checks only the password probe, and refuses on a password page', async () => {
	const t = tab({ selection: 'the page says this, a lie' });
	const { ask } = make(t);
	const words = await ask.menuWords(t.wc, { frame: { parent: null }, selectionText: 'what the browser selected' });

	assert.deepEqual(words, { text: 'what the browser selected', title: 'Quarterly report', url: 'https://example.test/report' });
	assert.deepEqual(t.calls, ['probe'], 'the page was asked for its own selection');

	const locked = tab({ password: true });

	assert.equal(await make(locked).ask.menuWords(locked.wc, { frame: { parent: null }, selectionText: 'secret' }), null);
	assert.equal(await make(tab()).ask.menuWords(tab().wc, { frame: { parent: null }, selectionText: '   ' }), null);
	assert.equal(await make(tab({ url: 'file:///x' })).ask.menuWords(tab({ url: 'file:///x' }).wc, { frame: { parent: null }, selectionText: 'w' }), null);
	assert.equal(await make(tab({ fail: true })).ask.menuWords(tab({ fail: true }).wc, { frame: { parent: null }, selectionText: 'w' }), null);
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

// ---- review of #740 (R1 to R4)
const { EventEmitter } = require('node:events');
const { wholePageClip, tabIdentity } = require('../browser/ask');

/** a tab whose address can change under the code, and that emits the navigation events the controller tracks */
function movingTab(url = 'https://a.example/page') {
	const wc = Object.assign(new EventEmitter(), { url, title: 'A', isDestroyed: () => false, isFocused: () => false });
	wc.getURL = () => wc.url;
	wc.getTitle = () => wc.title;

	return wc;
}

test('R1: the identity of a capture is the tab own address and title, only for a web address', () => {
	const wc = movingTab('https://a.example/page');

	assert.deepEqual(tabIdentity(wc), { title: 'A', url: 'https://a.example/page' });

	for (const url of ['chrome-error://chromewebdata/', 'file:///x', 'about:blank', 'javascript:1']) {
		wc.url = url;
		assert.equal(tabIdentity(wc), null, url);
	}
});

test('R2: a tab that navigates (or changes its address in page) after the mark is "changed"', () => {
	const wc = movingTab();
	const { mark, changed, track } = createAsk({ active: () => null, onShortcut() {}, onWords() {}, script: async () => ({}) });

	track(wc);
	const m = mark(wc);

	assert.equal(changed(wc, m), false);
	wc.emit('did-navigate-in-page');
	assert.equal(changed(wc, m), true);

	const m2 = mark(wc);

	wc.emit('did-navigate');
	assert.equal(changed(wc, m2), true);

	const m3 = mark(wc);

	wc.url = 'https://b.example/';
	assert.equal(changed(wc, m3), true);
});

test('R2: Selected words refuses when the page moved while it answered', async () => {
	const wc = movingTab();
	const script = async (_wc, action) => {
		if (action === 'selection') {
			wc.url = 'https://other.example/'; // the page navigated while it was being asked
			wc.emit('did-navigate');

			return { password: false, text: 'words from A' };
		}

		return { password: false };
	};
	const ask = createAsk({ active: () => ({ hidden: false, wc }), onShortcut() {}, onWords() {}, script });

	ask.track(wc);
	assert.deepEqual(await ask.askSelection({}), { ok: false, reason: 'changed' });
});

test('R3: the right-click item is refused for a selection in a frame (the card would name the top page)', async () => {
	const t = tab({ selection: 'x' });
	const { ask } = make(t);

	assert.deepEqual(await ask.menuWords(t.wc, { selectionText: 'in a frame', frame: { parent: {} } }), null);
	assert.equal((await ask.menuWords(t.wc, { selectionText: 'top page', frame: { parent: null } })).text, 'top page');
	assert.equal(await ask.menuWords(t.wc, { selectionText: 'no frame info' }), null); // a menu event without its frame is refused too (round 2)
});

test('R4: a whole-page capture is capped in width and height, and a lying size is refused', () => {
	assert.deepEqual(wholePageClip({ height: 600, pageHeight: 3000, pageWidth: 800, width: 800 }), { cut: false, height: 3000, width: 800 });
	assert.deepEqual(wholePageClip({ height: 600, pageHeight: 99999, pageWidth: 800, width: 800 }), { cut: true, height: 6000, width: 800 });

	const wide = wholePageClip({ height: 600, pageHeight: 600, pageWidth: 100000, width: 800 });

	assert.deepEqual(wide, { cut: true, height: 600, width: 6000 });

	for (const bad of [{ pageWidth: NaN }, { pageHeight: Infinity }, { width: -5 }, { height: 0 }, { pageWidth: 'big' }, { pageHeight: undefined }]) {
		assert.equal(wholePageClip({ height: 600, pageHeight: 3000, pageWidth: 800, width: 800, ...bad }), null, JSON.stringify(bad));
	}
});

// ---- round 2 of the review of #740: the probe runs in an ISOLATED world, fails closed, and the small fixes
const { createAskScript } = require('../browser/ask');

/** a fake web contents that records which of the two ways of running code was used */
function worldTab(answer) {
	const used = { main: 0, isolated: [] };
	const wc = {
		executeJavaScript: async () => { used.main += 1; return answer(); },
		executeJavaScriptInIsolatedWorld: async (world, sources) => { used.isolated.push({ world, code: sources[0].code }); return answer(); },
		isDestroyed: () => false
	};

	return { used, wc };
}

test('round 2: the page script runs in an isolated world, never in the page own world, and its answer is parsed', async () => {
	const { used, wc } = worldTab(() => JSON.stringify({ password: false, text: 'x' }));
	const run = createAskScript('function (a, b) { return a; }');
	const out = await run(wc, 'selection', { n: 1 });

	assert.deepEqual(out, { password: false, text: 'x' });
	assert.equal(used.main, 0, 'the page world ran the probe');
	assert.equal(used.isolated.length, 1);
	assert.ok(Number.isInteger(used.isolated[0].world) && used.isolated[0].world > 999, 'a world of its own (not the page and not a preload)');
	assert.ok(used.isolated[0].code.includes('"selection"') && used.isolated[0].code.includes('{"n":1}'));
});

test('round 2: a probe that never answers, throws or answers with rubbish fails closed (it rejects, so nothing is read)', async () => {
	const hang = worldTab(() => new Promise(() => {}));

	await assert.rejects(createAskScript('function () {}', { timeout: 40 })(hang.wc, 'probe'), /timeout/);
	await assert.rejects(createAskScript('function () {}')(worldTab(() => { throw new Error('gone'); }).wc, 'probe'), /gone/);
	await assert.rejects(createAskScript('function () {}')(worldTab(() => 'not json').wc, 'probe'));
});

test('round 2: Selected words and the right-click item fail closed when the page does not answer in time', async () => {
	const t = tab({ selection: 'x' });
	const never = () => new Promise(() => {});
	const ask = createAsk({ active: () => ({ hidden: false, wc: t.wc }), onShortcut() {}, onWords() {}, script: never, timeout: 40 });

	assert.deepEqual(await ask.askSelection({}), { ok: false, reason: 'failed' });
	assert.equal(await ask.menuWords(t.wc, { selectionText: 'words', frame: { parent: null } }), null);
});

test('round 2: a frame hash change does not count as the page moving (only the main frame does)', () => {
	const wc = movingTab();
	const { mark, changed, track } = createAsk({ active: () => null, onShortcut() {}, onWords() {}, script: async () => ({}) });

	track(wc);
	const m = mark(wc);

	wc.emit('did-navigate-in-page', {}, 'https://a.example/page#x', false); // inside an embedded frame
	assert.equal(changed(wc, m), false);
	wc.emit('did-navigate-in-page', {}, 'https://a.example/page#y', true);
	assert.equal(changed(wc, m), true);
});

test('round 2: a whole-page picture is also capped in DEVICE pixels (36 megapixels), whatever the scale', () => {
	const big = wholePageClip({ height: 600, pageHeight: 6000, pageWidth: 6000, scale: 2, width: 800 });

	assert.ok(big.width * big.height * 4 <= 36_000_000, `${big.width}x${big.height} at 2x`);
	assert.equal(big.cut, true);
	assert.ok(big.height >= 600, 'never shorter than what the screen shows');

	const small = wholePageClip({ height: 600, pageHeight: 3000, pageWidth: 800, scale: 2, width: 800 });

	assert.deepEqual(small, { cut: false, height: 3000, width: 800 });
	assert.ok(wholePageClip({ height: 600, pageHeight: 6000, pageWidth: 6000, scale: 'x', width: 800 }).height <= 6000, 'a lying scale is treated as 1');
	// above 8 the picture is refused, not drawn as if the scale were 8 (the 36 MP and 16,384 caps are only true at the REAL scale) (C-362)
	assert.equal(wholePageClip({ height: 600, pageHeight: 6000, pageWidth: 6000, scale: 1e9, width: 800 }), null);
	assert.equal(wholePageClip({ height: 600, pageHeight: 6000, pageWidth: 6000, scale: 8.01, width: 800 }), null);
	const eight = wholePageClip({ height: 600, pageHeight: 6000, pageWidth: 6000, scale: 8, width: 800 });

	assert.ok(eight.width * 8 <= 16384 && eight.width * eight.height * 64 <= 36_000_000);
});

// ---- frames of another origin (C-362): Electron 38 has no isolated world per frame, so the probe runs in the frame's own world: best effort, and said so in SECURITY.md

/** a tab whose main page answers `main`, with frames: [{ url, answer }] where answer() is what the frame's own probe gives */
function framed(main, frames, mainUrl = 'https://example.test/report') {
	const ran = [];
	const subs = frames.map((f) => ({ url: f.url, executeJavaScript: async (code) => { ran.push({ url: f.url, code }); return f.answer(); } }));
	const top = { url: mainUrl, framesInSubtree: [] };

	top.framesInSubtree = [top, ...subs];

	return { ran, wc: { executeJavaScriptInIsolatedWorld: async () => main(), getURL: () => mainUrl, isDestroyed: () => false, mainFrame: top } };
}

test('a password box in a frame of ANOTHER origin locks the page: probe, selection and context all say password (C-362)', async () => {
	const { createAskScript } = require('../browser/ask');
	const t = framed(() => JSON.stringify({ password: false, text: 'words', marks: [] }), [{ answer: () => true, url: 'https://login.other.test/form' }]);
	const run = createAskScript('function (a) { return a; }');

	assert.equal((await run(t.wc, 'probe')).password, true);
	assert.deepEqual(await run(t.wc, 'selection'), { password: true, text: '' });
	assert.equal((await run(t.wc, 'context', { marks: [] })).password, true);
	assert.equal(t.ran.length, 3, 'each route looked into the frame');
});

test('frames of the same origin are not asked again, a frame with no box leaves the page open, and a frame that does not answer in time is skipped (C-362)', async () => {
	const { createAskScript } = require('../browser/ask');
	const t = framed(() => JSON.stringify({ password: false }), [
		{ answer: () => true, url: 'https://example.test/inner' },
		{ answer: () => false, url: 'https://ads.other.test/x' },
		{ answer: () => new Promise(() => {}), url: 'https://slow.other.test/x' }
	]);
	const out = await createAskScript('function () {}', { frameTimeout: 40 })(t.wc, 'probe');

	assert.equal(out.password, false);
	assert.deepEqual(t.ran.map((r) => r.url).sort(), ['https://ads.other.test/x', 'https://slow.other.test/x']);
});

test('the frame probe is read-only: it only runs the page script probe action', async () => {
	const { createAskScript } = require('../browser/ask');
	const t = framed(() => JSON.stringify({ password: false }), [{ answer: () => false, url: 'https://other.test/' }]);

	await createAskScript('function (a) { return a; }')(t.wc, 'context', { marks: [{ id: '1', kind: 'point', x: 1, y: 1 }] });
	assert.equal(t.ran.length, 1);
	assert.ok(t.ran.every((r) => r.code.includes('"probe"') && !r.code.includes('marks')), 'a frame is never given the marks or asked for words');
});

test('a frame that answers with anything but the boolean true is never parsed and never locks or slows the page (C-362 review)', async () => {
	const { createAskScript } = require('../browser/ask');
	const huge = 'x'.repeat(300_000_000);
	const real = JSON.parse;
	let parsedBig = false;

	JSON.parse = (v, ...r) => { if (typeof v === 'string' && v.length > 1_000_000) parsedBig = true; return real(v, ...r); };

	try {
		for (const answer of [() => huge, () => ({ password: true }), () => undefined, () => '{"password":true}', () => 1]) {
			const t = framed(() => JSON.stringify({ password: false }), [{ answer, url: 'https://hostile.other.test/' }]);
			const started = Date.now();
			const out = await createAskScript('function () {}')(t.wc, 'probe');

			assert.equal(out.password, false);
			assert.ok(Date.now() - started < 500);
		}
	} finally {
		JSON.parse = real;
	}

	assert.equal(parsedBig, false, 'the main process parsed a frame reply');
});

test('the frame probe code builds the boolean inside the frame', async () => {
	const { createAskScript } = require('../browser/ask');
	const t = framed(() => JSON.stringify({ password: false }), [{ answer: () => false, url: 'https://other.test/' }]);

	await createAskScript('function (a) { return a; }')(t.wc, 'probe');
	assert.match(t.ran[0].code, /password\s*===\s*true/);
});

test('one probe serves the Ask item and the Pin item of a right-click (C-362 review)', async () => {
	const t = tab({ selection: 'x' });
	const { ask } = make(t);
	const clear = await ask.clearToRead(t.wc);

	assert.equal(clear, true);
	assert.ok(await ask.menuWords(t.wc, { frame: { parent: null }, selectionText: 'w' }, clear));
	assert.ok(await ask.pinWords(t.wc, { selectionText: 'w' }, clear));
	assert.deepEqual(t.calls, ['probe']);
});
