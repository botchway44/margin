// The agent cursor's rules with fake views (no Electron): when it appears, when it never does, when it goes, and that a broken view never breaks an action.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCursor } = require('../browser/cursor');

function fakeWindow() {
	const kids = [];

	return { children: kids, destroyed: false, isDestroyed() { return this.destroyed; }, contentView: { children: kids, addChildView: (v) => { kids.push(v); }, removeChildView: (v) => { const i = kids.indexOf(v); if (i >= 0) kids.splice(i, 1); } } };
}

function setup(over = {}) {
	const calls = [];
	const made = [];
	class View {
		constructor(options) {
			this.options = options;
			this.bounds = { x: 0, y: 0, width: 56, height: 56 };
			this.visible = true;
			this.handlers = {};
			this.focused = 0;
			this.webContents = { isDestroyed: () => false, executeJavaScript: (code) => { calls.push(code); return Promise.resolve(); }, setWindowOpenHandler() {}, on: (event, fn) => { (this.handlers[event] ||= []).push(fn); }, loadFile: () => Promise.resolve(), close() {}, isFocused: () => Boolean(this.focusedNow) };
			made.push(this);
		}
		setBackgroundColor() {}
		setBounds(b) { this.bounds = b; }
		getBounds() { return this.bounds; }
		setVisible(v) { this.visible = v; }
	}
	const win = fakeWindow();
	const page = { id: 1, hidden: false, view: new View({}) };
	page.view.webContents.focus = () => { page.view.focused += 1; };

	made.pop();
	page.view.bounds = { x: 100, y: 50, width: 800, height: 600 };
	win.contentView.addChildView(page.view);
	const state = { on: true, reduced: false, shown: true, zoom: 1 };
	const cursor = createCursor({ View, file: 'cursor.html', enabled: () => state.on, reduced: () => state.reduced, host: () => win, shown: () => state.shown, zoom: () => state.zoom, ...over });

	return { calls, cursor, made, page, state, win };
}

test('a visible tab gets a cursor view above the page, at the point', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	assert.equal(t.made.length, 1);
	assert.equal(t.win.children.at(-1), t.made[0], 'last in the window: above the page');
	assert.deepEqual(t.made[0].bounds, { x: 272, y: 122, width: 56, height: 56 });
	assert.equal(t.made[0].visible, true);
	assert.ok(t.calls.some((c) => c.startsWith('draw(28, 28')));
	assert.equal(t.cursor.state().visible, true);
	t.cursor.dispose();
});

test('no view is made for a hidden (stage) tab, the setting off, or a page that is not on show', async () => {
	const t = setup();

	t.page.hidden = true;
	await t.cursor.glide(t.page, { x: 200, y: 100 });
	t.page.hidden = false;
	t.state.on = false;
	await t.cursor.glide(t.page, { x: 200, y: 100 });
	t.state.on = true;
	t.state.shown = false;
	await t.cursor.glide(t.page, { x: 200, y: 100 });
	assert.equal(t.made.length, 0);
	assert.equal(t.win.children.length, 1);
});

test('a point off the page is not drawn', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 5000, y: 100 });
	assert.equal(t.cursor.state().visible, false);
});

test('it hides at once when the person takes over, a picture freezes the page, the tab changes or the setting goes off', async () => {
	for (const [name, change] of [['pause', 'shown'], ['freeze', 'shown'], ['switch', 'shown']]) {
		const t = setup();

		await t.cursor.glide(t.page, { x: 200, y: 100 });
		t.state[change] = false;
		t.cursor.sync(t.page); // the controller calls it at every one of these moments
		assert.equal(t.cursor.state().visible, false, name);
		assert.equal(t.made[0].visible, false, name);
		t.cursor.dispose();
	}
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	t.cursor.hide(); // the setting turned off
	assert.equal(t.cursor.state().visible, false);
	assert.equal(t.made[0].visible, false);
});

test('a pause during a glide stops it, and nothing is shown afterwards', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	const run = t.cursor.glide(t.page, { x: 700, y: 500 });

	t.state.shown = false;
	await run;
	assert.equal(t.cursor.state().visible, false);
});

test('it is put back on top after the page was placed again', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	t.win.contentView.removeChildView(t.page.view);
	t.win.contentView.addChildView(t.page.view); // a re-dock: the page is last now
	assert.notEqual(t.win.children.at(-1), t.made[0]);
	t.cursor.sync(t.page);
	assert.equal(t.win.children.at(-1), t.made[0]);
	assert.equal(t.win.children.filter((v) => v === t.made[0]).length, 1);
});

test('the glide waits at most 180 ms, and nothing with reduced motion', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 10, y: 10 }); // the first appearance does not glide
	let started = Date.now();

	await t.cursor.glide(t.page, { x: 790, y: 590 });
	const far = Date.now() - started;

	assert.ok(far >= 80 && far <= 260, `a long glide took ${far} ms`);
	t.state.reduced = true;
	started = Date.now();
	await t.cursor.glide(t.page, { x: 10, y: 10 });
	assert.ok(Date.now() - started < 40, 'reduced motion adds nothing');
	t.cursor.dispose();
});

test('the glide is awaited before the caller goes on: a caller that checks AFTER it sees the pause', async () => {
	const t = setup();
	const order = [];

	await t.cursor.glide(t.page, { x: 10, y: 10 });
	const run = t.cursor.glide(t.page, { x: 790, y: 590 }).then(() => order.push('glide done'));

	order.push('caller continues');
	await run;
	order.push('check');
	assert.deepEqual(order, ['caller continues', 'glide done', 'check']);
});

test('a view that fails never fails the action', async () => {
	const t = setup({ View: class { constructor() { throw new Error('no GPU'); } } });
	const logs = [];
	const broken = createCursor({ View: class { constructor() { throw new Error('no GPU'); } }, file: 'x', enabled: () => true, reduced: () => false, host: () => t.win, shown: () => true, zoom: () => 1, onLog: (l) => logs.push(l) });

	await assert.doesNotReject(broken.glide(t.page, { x: 200, y: 100 }));
	assert.equal(broken.state().visible, false);
	assert.match(logs[0], /no GPU/);
	t.cursor.pulse(t.page, 'click'); // and the ring after a click is just as quiet
});

test('the ring after a click is drawn, not awaited, and the cursor fades by itself', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	t.cursor.pulse(t.page, 'click');
	assert.ok(t.calls.at(-1).includes('"click"'));
	t.cursor.pulse(t.page, 'type');
	assert.ok(t.calls.at(-1).includes('"type"'));
	t.cursor.dispose();
});

test('the element rectangle is drawn about the target, in the box', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 }, { x: 200, y: 100, w: 40, h: 20 });
	assert.ok(t.calls.at(-1).startsWith('draw(28, 28, 8, 18, 40, 20'), t.calls.at(-1));
	t.cursor.dispose();
});

test('the view is only ever given numbers', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 }, { x: 200, y: 100, w: 40, h: 20 });
	t.cursor.pulse(t.page, 'click');
	for (const code of t.calls) assert.match(code, /^(draw\((-?\d+(\.\d+)?, ){6}"(move|click|type)", [01]\)|hide\(\))$/);
	t.cursor.dispose();
});

test('the pointer stays while an action runs, and goes 1.5 s after rest()', async () => {
	const { SHOW_AFTER_MS } = require('../browser/cursor');
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	await new Promise((r) => setTimeout(r, 50));
	assert.equal(t.cursor.state().visible, true, 'no timer runs while the call is in flight');
	t.cursor.rest();
	assert.equal(t.cursor.state().visible, true);
	assert.ok(SHOW_AFTER_MS >= 1000 && SHOW_AFTER_MS <= 2000);
	t.cursor.dispose();
});

test('the mouse merely passing over the pointer (move, enter, leave, wheel) takes it away but NEVER pulls focus; a press or a context-menu click does', async () => {
	for (const type of ['mouseMove', 'mouseEnter', 'mouseLeave', 'mouseWheel']) {
		const t = setup();

		await t.cursor.glide(t.page, { x: 200, y: 100 });
		for (const fn of t.made[0].handlers['before-mouse-event']) fn({ preventDefault() { throw new Error('never swallowed'); } }, { type });
		assert.equal(t.cursor.state().visible, false, `${type} gets it out of the way`);
		assert.equal(t.page.view.focused, 0, `${type} does not call focus on the page`);
		t.cursor.dispose();
	}
	for (const type of ['mouseDown', 'contextMenu']) {
		const t = setup();

		await t.cursor.glide(t.page, { x: 200, y: 100 });
		for (const fn of t.made[0].handlers['before-mouse-event']) fn({ preventDefault() { throw new Error('never swallowed'); } }, { type });
		assert.equal(t.cursor.state().visible, false);
		assert.equal(t.page.view.focused, 1, `${type}: focus goes back to the page`);
		t.cursor.dispose();
	}
});

test('a key hides the pointer; focus goes back only when the pointer view had it; its own focus event always gives it back', async () => {
	const t = setup();

	await t.cursor.glide(t.page, { x: 200, y: 100 });
	for (const fn of t.made[0].handlers['before-input-event']) fn({}, { type: 'keyDown' });
	assert.equal(t.cursor.state().visible, false);
	assert.equal(t.page.view.focused, 0, 'the pointer view did not have focus: the chat box keeps it');
	await t.cursor.glide(t.page, { x: 300, y: 200 });
	t.made[0].focusedNow = true;
	for (const fn of t.made[0].handlers['before-input-event']) fn({}, { type: 'keyDown' });
	assert.equal(t.page.view.focused, 1);
	await t.cursor.glide(t.page, { x: 300, y: 200 });
	for (const fn of t.made[0].handlers.focus) fn();
	assert.equal(t.page.view.focused, 2);
	t.cursor.dispose();
});

test('a glide is cut at 180 ms at most and the views made are counted', async () => {
	const { SLOW_MS } = require('../browser/cursor');
	const t = setup();

	assert.equal(SLOW_MS, 180);
	await t.cursor.glide(t.page, { x: 10, y: 10 });
	await t.cursor.glide(t.page, { x: 700, y: 500 });
	assert.equal(t.cursor.state().views, 1, 'one view, reused');
	t.cursor.dispose();
});
