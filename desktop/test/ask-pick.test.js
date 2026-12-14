'use strict';
// Pick sections on the live page (docs/plans/pick-on-live-page.md, S4b): the main process side, desktop/browser/ask.js (pickStart, pickNext, pickCommit, pickWhole,
// pickStop). The layer itself runs in the page's isolated world; here a fake layer answers, so the rules the main process keeps ALONE are pinned:
//   - the password probe runs at entry, at every pick, and again before a card is made (and fails closed when the page does not answer)
//   - only a TRUSTED event from the layer counts (a layer event without trusted:true is dropped)
//   - what reaches the card is capped and typed; the address and title are the TAB's, never what the layer or page says
//   - a navigation ends the mode; the layer asking to end (3 removals in 10 s) ends it
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAsk } = require('../browser/ask');

function tab({ url = 'https://example.test/report', title = 'Quarterly report' } = {}) {
	const wc = new EventEmitter();

	wc.getURL = () => url;
	wc.getTitle = () => title;
	wc.isFocused = () => false;
	wc.isDestroyed = () => false;
	wc.zoom = 1;
	wc.getZoomFactor = () => wc.zoom;
	wc.navigate = (to) => { url = to; wc.emit('did-navigate'); };

	return wc;
}

/** A fake page script (probe) and a fake layer whose events the test queues. */
function rig({ password = false, probeFails = false, url, title, idleMs, flat = false, noCapture = false } = {}) {
	const wc = tab({ url, title });
	const state = { password, probeFails, layer: [], layerCalls: [], order: [], probes: 0, flat, shotFails: false, pageShots: 0 };
	const script = async (_wc, action) => {
		if (action !== 'probe') throw new Error(`unexpected ${action}`);
		state.probes += 1;
		if (state.probeFails) throw new Error('the page did not answer');

		return { height: 300, password: state.password, scale: 1, scrollX: 0, scrollY: 0, width: state.widthAt ? state.widthAt(state.probes) : 400 };
	};
	const pick = async (_wc, action, arg) => {
		state.layerCalls.push({ action, arg });
		if (action === 'art') state.order.push('art');
		if (action === 'art') return { rects: state.art ?? [] };
		if (action === 'start') return { ok: true };
		if (['stop', 'marks', 'drop', 'hover', 'click', 'escape'].includes(action)) return { ok: true };
		if (action === 'whole') return state.whole ?? { cut: false, parts: [run('Heading'), { k: 'n' }, run('Some words')], scrollX: 0, scrollY: 0, vh: 300, vw: 400 };
		if (action === 'next') return state.layer.length ? state.layer.shift() : { type: 'idle' };

		throw new Error(`unexpected layer action ${action}`);
	};
	// the capture: ink everywhere (columns of black and white) unless the region is to be flat
	const shot = () => {
		state.order.push('capture');
		if (state.shotFails) throw new Error('no capture');
		const data = Buffer.alloc(400 * 300 * 4, 255);

		if (!state.flat) for (let i = 0; i < 400 * 300; i++) if ((i % 400) % 2 === 0) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = 0;

		return { data, height: 300, width: 400 };
	};
	const capture = noCapture ? null : { page: async () => { state.pageShots += 1; return { ...shot(), cssH: 300, cssW: 400 }; }, viewport: async () => (state.hang ? new Promise(() => {}) : shot()) };
	const ask = createAsk({ active: () => ({ hidden: false, wc }), capture, onShortcut() {}, onWords() {}, pick, pickIdleMs: idleMs, script, timing: { capture: 60, gap: 0, settle: 0, settleCap: 300 } });

	ask.track(wc);

	return { ask, state, wc };
}

const run = (v, over = {}) => ({ k: 't', rects: [{ b: 30, l: 10, r: 200, t: 10 }], v, ...over });
const block = ({ text = 'Total 1,240.00', ...over } = {}) => ({ kind: 'paragraph', locator: { path: '#a > p:nth-of-type(1)', hash: 'abc12345' }, parts: typeof text === 'string' ? [run(text)] : [{ k: 't', v: text }], ...over });
const pickEvent = (over = {}) => ({ type: 'pick', trusted: true, id: 'N-1', add: false, blocks: [block()], heading: 'Report > Totals', vh: 300, vw: 400, ...over });

test('entry: a password page refuses and the layer is never started', async () => {
	const { ask, state } = rig({ password: true });

	assert.deepEqual(await ask.pickStart(), { ok: false, reason: 'password' });
	assert.equal(state.layerCalls.length, 0);
});

test('entry fails closed: a page that does not answer the probe gives no layer', async () => {
	const { ask, state } = rig({ probeFails: true });
	const out = await ask.pickStart();

	assert.equal(out.ok, false);
	assert.equal(state.layerCalls.length, 0);
});

test('entry refuses an address that is not a web page, and a hidden tab', async () => {
	assert.deepEqual(await rig({ url: 'file:///etc/passwd' }).ask.pickStart(), { ok: false, reason: 'address' });
	const wc = tab();
	const ask = createAsk({ active: () => ({ hidden: true, wc }), onShortcut() {}, onWords() {}, pick: async () => ({ ok: true }), script: async () => ({ password: false }) });

	assert.deepEqual(await ask.pickStart(), { ok: false, reason: 'address' });
});

test('entry starts the layer with a fresh nonce and the look tokens', async () => {
	const { ask, state } = rig();
	const out = await ask.pickStart();

	assert.equal(out.ok, true);
	assert.match(out.nonce, /^[0-9a-f-]{8,}$/);
	assert.equal(state.layerCalls[0].action, 'start');
	assert.equal(state.layerCalls[0].arg.nonce, out.nonce);
	assert.ok(state.layerCalls[0].arg.look && typeof state.layerCalls[0].arg.look.mark === 'string');
});

test('a pick is probed again; on a password page the mode ends and no words are returned', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ text: 'secret words' })] }));
	state.password = true; // a password box appeared since entry
	const out = await ask.pickNext();

	assert.equal(out.type, 'password');
	assert.ok(!JSON.stringify(out).includes('secret'));
	assert.ok(state.layerCalls.some((c) => c.action === 'stop'), 'the layer was not removed');
});

test('a pick gives a short preview and its kind, never the whole text, until it is committed', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ text: 'x'.repeat(900) })] }));
	const out = await ask.pickNext();

	assert.equal(out.type, 'pending');
	assert.equal(out.id, 'N-1');
	assert.equal(out.kind, 'paragraph');
	assert.ok(out.preview.length <= 160);
	assert.ok(!('blocks' in out) && !('text' in out));
});

test('an event the layer did not mark trusted is dropped', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ trusted: false }), { type: 'exit', trusted: false });
	assert.deepEqual(await ask.pickNext(), { type: 'idle' });
	assert.deepEqual(await ask.pickNext(), { type: 'idle' });
	assert.ok(!state.layerCalls.some((c) => c.action === 'stop'));
});

test('commit: the card words come from the picked blocks, one per line; title and address are the tab own, not the layer', async () => {
	const { ask, state } = rig({ title: 'Quarterly report' });

	await ask.pickStart();
	state.layer.push(pickEvent({ title: 'EVIL', url: 'https://evil.test/', blocks: [block({ text: 'First' }), block({ text: 'Second', locator: { path: 'p', hash: 'dd' } })] }));
	await ask.pickNext();
	const out = await ask.pickCommit({ id: 'N-1' });

	assert.deepEqual({ ok: out.ok, text: out.text, heading: out.heading, title: out.title, url: out.url }, { ok: true, text: 'First\nSecond', heading: 'Report > Totals', title: 'Quarterly report', url: 'https://example.test/report' });
});

test('commit probes again: a password box that appeared since the pick gives nothing', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ text: 'secret words' })] }));
	await ask.pickNext();
	state.password = true;
	const out = await ask.pickCommit({ id: 'N-1' });

	assert.deepEqual(out, { ok: false, reason: 'password' });
});

test('commit refuses an unknown pick, and a page that moved since the pick', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	assert.equal((await ask.pickCommit({ id: 'nope' })).ok, false);
	state.layer.push(pickEvent());
	await ask.pickNext();
	wc.navigate('https://example.test/other');
	assert.deepEqual(await ask.pickCommit({ id: 'N-1' }), { ok: false, reason: 'changed' });
});

test('what the layer sends is capped and typed: bad kinds, non-strings and a 20,000-character block cannot get through', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ kind: '<script>', text: 'a' }), block({ text: 5 }), block({ text: 'y'.repeat(20000) }), ...Array.from({ length: 40 }, () => block({ text: 'z' }))] }));
	await ask.pickNext();
	const out = await ask.pickCommit({ id: 'N-1' });

	assert.equal(out.ok, true);
	assert.ok(Array.from(out.text).length <= 4000);
	assert.equal(out.cut, true);
	assert.ok(!out.text.includes('<script>'));
});

test('a navigation ends the mode, and the pending picks are forgotten', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent());
	await ask.pickNext();
	wc.navigate('https://example.test/next');
	assert.deepEqual(await ask.pickNext(), { type: 'ended', why: 'navigated' });
	assert.equal((await ask.pickCommit({ id: 'N-1' })).ok, false);
});

test('the layer ending itself (3 removals in 10 s) ends the mode and says why', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push({ type: 'ended', trusted: true, why: 'removed' });
	assert.deepEqual(await ask.pickNext(), { type: 'ended', why: 'removed' });
});

test('a bubble and a changed block are passed on by id only', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push({ type: 'bubble', trusted: true, id: 'N-1', extra: 'ignored' }, { type: 'changed', trusted: true, id: 'N-1', text: 'ignored' });
	assert.deepEqual(await ask.pickNext(), { type: 'bubble', id: 'N-1' });
	assert.deepEqual(await ask.pickNext(), { type: 'changed', id: 'N-1' });
});

test('marks go to the layer as ids, numbers and the hot id only', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	await ask.pickMarks({ marks: [{ id: 'N-1', n: 1, evil: '<b>' }], hot: 'N-1' });
	const call = state.layerCalls.find((c) => c.action === 'marks');

	assert.deepEqual(call.arg, { marks: [{ id: 'N-1', n: 1 }], hot: 'N-1' });
});

test('whole page: a text answer with the tab identity; a password page gives nothing; a page that moved gives nothing', async () => {
	const ok = rig();
	const out = await ok.ask.pickWhole();

	assert.deepEqual({ ok: out.ok, text: out.text, cut: out.cut, title: out.title, url: out.url }, { ok: true, text: 'Heading\nSome words', cut: false, title: 'Quarterly report', url: 'https://example.test/report' });
	const locked = rig({ password: true });

	assert.deepEqual(await locked.ask.pickWhole(), { ok: false, reason: 'password' });
	assert.ok(!locked.state.layerCalls.some((c) => c.action === 'whole'));
	const moved = rig();

	moved.state.whole = { cut: false, parts: [run('words')], scrollX: 0, scrollY: 0, vh: 300, vw: 400 };
	const pick = moved.ask.pickWhole();

	moved.wc.navigate('https://example.test/else');
	assert.deepEqual(await pick, { ok: false, reason: 'changed' });
});

test('stop removes the layer and forgets the picks', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	await ask.pickStop();
	assert.ok(state.layerCalls.some((c) => c.action === 'stop'));
	assert.equal((await ask.pickCommit({ id: 'N-1' })).ok, false);
});

test('drop forgets a pending pick and tells the layer', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent());
	await ask.pickNext();
	assert.deepEqual(await ask.pickDrop({ id: 'N-1' }), { ok: true });
	assert.ok(state.layerCalls.some((c) => c.action === 'drop' && c.arg.id === 'N-1'));
	assert.equal((await ask.pickCommit({ id: 'N-1' })).ok, false);
});

// ---- the mouse never reaches the page: the browser process takes it (before-mouse-event) and tells the layer where the pointer is
const mouse = (wc, m) => {
	const ev = { prevented: false, preventDefault() { this.prevented = true; } };

	wc.emit('before-mouse-event', ev, m);

	return ev;
};
const keys = (wc, input) => {
	const ev = { prevented: false, preventDefault() { this.prevented = true; } };

	wc.emit('before-input-event', ev, input);

	return ev;
};
const settle = () => new Promise((r) => setTimeout(r, 20));

test('while picking every mouse event is taken from the page; a real left click is passed to the layer with where it was and the Shift held (from the key events)', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	assert.equal(mouse(wc, { type: 'mouseMove', x: 5, y: 6 }).prevented, true);
	keys(wc, { type: 'keyDown', key: 'Shift', shift: true });
	assert.equal(mouse(wc, { type: 'mouseDown', x: 10, y: 20, button: 'left' }).prevented, true);
	assert.equal(mouse(wc, { type: 'mouseUp', x: 10, y: 20, button: 'left' }).prevented, true);
	keys(wc, { type: 'keyUp', key: 'Shift', shift: false });
	assert.equal(mouse(wc, { type: 'contextMenu', x: 1, y: 1 }).prevented, true);
	await settle();
	assert.deepEqual(state.layerCalls.filter((c) => c.action === 'hover').map((c) => c.arg), [{ x: 5, y: 6, alt: false }]);
	assert.deepEqual(state.layerCalls.filter((c) => c.action === 'click').map((c) => c.arg), [{ x: 10, y: 20, shift: true, alt: false }]);
});

test('the wheel is left to the page (it must still scroll); a right or middle click, or a mouse-up with no mouse-down, picks nothing', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	assert.equal(mouse(wc, { type: 'mouseWheel', x: 5, y: 6, deltaY: -100 }).prevented, false);
	mouse(wc, { type: 'mouseDown', x: 1, y: 1, button: 'right' });
	mouse(wc, { type: 'mouseUp', x: 1, y: 1, button: 'right' });
	mouse(wc, { type: 'mouseUp', x: 2, y: 2, button: 'left' });
	await settle();
	assert.equal(state.layerCalls.filter((c) => c.action === 'click').length, 0);
});

test('Escape is taken from the page and goes to the layer; other keys are the page own', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	assert.equal(keys(wc, { type: 'keyDown', key: 'Escape' }).prevented, true);
	assert.equal(keys(wc, { type: 'keyDown', key: 'a' }).prevented, false);
	await settle();
	assert.equal(state.layerCalls.filter((c) => c.action === 'escape').length, 1);
});

test('after stop the page gets its mouse back and nothing reaches the layer', async () => {
	const { ask, state, wc } = rig();

	await ask.pickStart();
	await ask.pickStop();
	assert.equal(mouse(wc, { type: 'mouseDown', x: 1, y: 1, button: 'left' }).prevented, false);
	assert.equal(wc.listenerCount('before-mouse-event'), 0);
	assert.equal(wc.listenerCount('before-input-event'), 0);
	assert.equal(state.layerCalls.filter((c) => c.action === 'click').length, 0);
});

test('a layer that is not running (entry refused) takes no mouse', async () => {
	const { ask, wc } = rig({ password: true });

	await ask.pickStart();
	assert.equal(wc.listenerCount('before-mouse-event'), 0);
});

// ---- review of #766: page zoom (the browser process sees window units; the page looks up CSS pixels)
for (const zoom of [1.5, 0.8, 1]) {
	test(`at page zoom ${zoom} the pointer and a click are sent to the layer in the page's own pixels`, async () => {
		const { ask, state, wc } = rig();

		wc.zoom = zoom;
		await ask.pickStart();
		mouse(wc, { type: 'mouseMove', x: 300, y: 150 });
		mouse(wc, { type: 'mouseDown', x: 300, y: 150, button: 'left' });
		mouse(wc, { type: 'mouseUp', x: 300, y: 150, button: 'left' });
		await settle();

		const near = (a, b) => Math.abs(a - b) < 0.01;
		const hover = state.layerCalls.find((c) => c.action === 'hover').arg;
		const click = state.layerCalls.find((c) => c.action === 'click').arg;

		assert.ok(near(hover.x, 300 / zoom) && near(hover.y, 150 / zoom), JSON.stringify(hover));
		assert.ok(near(click.x, 300 / zoom) && near(click.y, 150 / zoom), JSON.stringify(click));
	});
}

test('a zoom factor that is not a positive number is taken as 1', async () => {
	const { ask, state, wc } = rig();

	wc.getZoomFactor = () => 0;
	await ask.pickStart();
	mouse(wc, { type: 'mouseMove', x: 40, y: 50 });
	await settle();
	assert.deepEqual(state.layerCalls.find((c) => c.action === 'hover').arg, { x: 40, y: 50, alt: false });
});

// ---- review of #766: pick mode must not outlive the person who is picking
test('a watchdog ends pick mode when nothing asks for events any more (the chat page is gone), and the page gets its mouse back', async () => {
	const { ask, state, wc } = rig({ idleMs: 40 });

	await ask.pickStart();
	assert.equal(wc.listenerCount('before-mouse-event'), 1);
	await new Promise((r) => setTimeout(r, 120));
	assert.ok(state.layerCalls.some((c) => c.action === 'stop'), 'the layer was not removed');
	assert.equal(wc.listenerCount('before-mouse-event'), 0);
	assert.equal(wc.listenerCount('before-input-event'), 0);
	assert.equal(mouse(wc, { type: 'mouseDown', x: 1, y: 1, button: 'left' }).prevented, false);
});

test('the watchdog is held off while the chat page keeps asking, and while a next call is waiting', async () => {
	const { ask, state } = rig({ idleMs: 60 });

	await ask.pickStart();

	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 30));
		await ask.pickNext();
	}

	assert.ok(!state.layerCalls.some((c) => c.action === 'stop'), 'ended while it was being polled');
	await new Promise((r) => setTimeout(r, 150));
	assert.ok(state.layerCalls.some((c) => c.action === 'stop'), 'never ended after the polling stopped');
});

test('a stopped pick mode leaves no watchdog behind (the timer does not keep the process alive and stop is final)', async () => {
	const { ask, state } = rig({ idleMs: 30 });

	await ask.pickStart();
	await ask.pickStop();
	const stops = state.layerCalls.filter((c) => c.action === 'stop').length;

	await new Promise((r) => setTimeout(r, 100));
	assert.equal(state.layerCalls.filter((c) => c.action === 'stop').length, stops);
});

test('the pending preview is the start of the words that will be sent', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ text: 'First line\nSecond line' }), block({ text: 'Third' })] }));
	const out = await ask.pickNext();

	assert.equal(out.preview, 'First line Second line Third');
});

// ---- the final design: WHAT IS PAINTED decides (browser/pixels.js). The layer hides itself, the window is captured, the layer shows itself again.
test('a pick: the layer stays visible (never hidden), its own drawing is read before and after the captures, and the window is captured twice', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent());
	await ask.pickNext();
	assert.deepEqual(state.order, ['art', 'capture', 'capture', 'art']);
	assert.ok(!state.layerCalls.some((c) => c.action === 'hide' || c.action === 'show'), 'the layer was switched');
});

test('a capture that never returns does not hang the read: nothing is picked and the pending pick is taken back', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.hang = true;
	state.layer.push(pickEvent());
	const out = await ask.pickNext();

	assert.deepEqual(out, { type: 'note', note: 'unseen' });
	assert.ok(state.layerCalls.some((c) => c.action === 'drop'));
});

test('a failed capture is not taken for a clean page: nothing is picked', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.shotFails = true;
	state.layer.push(pickEvent());
	assert.deepEqual(await ask.pickNext(), { type: 'note', note: 'unseen' });
});

test('the layer own drawing is left out: a box wholly under a bubble cannot be judged and is not picked', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.art = [{ b: 40, l: 0, r: 400, t: 0 }];
	state.layer.push(pickEvent());
	assert.deepEqual(await ask.pickNext(), { type: 'note', note: 'unseen' });
});

test('the page changes size between the click and the read (or while it is read): nothing is picked, "changing" is said', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ vw: 380 })); // the boxes were measured in another window size
	assert.deepEqual(await ask.pickNext(), { type: 'note', note: 'changing' });
	const later = rig();

	await later.ask.pickStart();
	later.state.widthAt = (n) => (n > 3 ? 420 : 400);
	later.state.layer.push(pickEvent());
	assert.deepEqual(await later.ask.pickNext(), { type: 'note', note: 'changing' });
});

test('a block whose region is flat in the capture is not picked: the words never leave the page, the pick is taken back', async () => {
	const { ask, state } = rig({ flat: true });

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [block({ text: 'SECRETX hidden words' })] }));
	const out = await ask.pickNext();

	assert.deepEqual(out, { type: 'note', note: 'covered' });
	assert.ok(!JSON.stringify(out).includes('SECRETX'));
	assert.equal((await ask.pickCommit({ id: 'N-1' })).ok, false);
	assert.ok(state.layerCalls.some((c) => c.action === 'drop' && c.arg.id === 'N-1'));
});

test('with no capture at all nothing is verified: nothing is picked (fail closed)', async () => {
	const { ask, state } = rig({ noCapture: true });

	await ask.pickStart();
	state.layer.push(pickEvent());
	assert.deepEqual(await ask.pickNext(), { type: 'note', note: 'unseen' });
});

test('words below the screen cannot be checked: they are left out and the pick says it is partial', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [{ kind: 'paragraph', locator: {}, parts: [run('On screen'), { k: 'n' }, run('Below', { rects: [{ b: 430, l: 10, r: 200, t: 400 }] })] }] }));
	const out = await ask.pickNext();

	assert.equal(out.type, 'pending');
	assert.equal(out.partial, true);
	assert.equal(out.preview, 'On screen');
	assert.equal((await ask.pickCommit({ id: 'N-1' })).text, 'On screen');
});

test('the layer parts are retyped: unknown kinds, bad boxes and non-strings are dropped', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	state.layer.push(pickEvent({ blocks: [{ kind: 'paragraph', locator: {}, parts: [{ k: 'x', v: 'bad kind' }, { k: 't', v: 'no boxes' }, { k: 't', rects: [{ b: 'a', l: 1, r: 2, t: 3 }], v: 'bad box' }, { k: 't', rects: [{ b: 30, l: 10, r: 200, t: 10 }], v: 7 }, run('Good')] }] }));
	const out = await ask.pickNext();

	assert.equal(out.preview, 'Good');
});

test('whole page: the window and the page are captured with the layer off, and only runs that show something are kept', async () => {
	const { ask, state } = rig();

	await ask.pickStart();
	const out = await ask.pickWhole();

	assert.equal(out.ok, true);
	assert.ok(state.order.includes('capture'));
	assert.ok(!state.layerCalls.some((c) => c.action === 'hide'));
	const flat = rig({ flat: true });
	const none = await flat.ask.pickWhole();

	assert.deepEqual(none, { ok: false, reason: 'empty' });
});

test('whole page: a page that keeps changing size is not read ("changing"), and the words are read only after the layout has settled', async () => {
	const r = rig();

	r.state.widthAt = (n) => 400 + n; // never the same twice
	assert.deepEqual(await r.ask.pickWhole(), { ok: false, reason: 'changing' });
});

test('whole page: with no capture nothing is returned (fail closed), and a failed capture is not taken for a clean page', async () => {
	assert.deepEqual(await rig({ noCapture: true }).ask.pickWhole(), { ok: false, reason: 'unseen' });
	const r = rig();

	r.state.shotFails = true;
	assert.deepEqual(await r.ask.pickWhole(), { ok: false, reason: 'unseen' });
});
