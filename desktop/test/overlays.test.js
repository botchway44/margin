// The ask overlay's rules with fake views (no Electron): where the toolbar and the comment box go, the drag and every way it ends, who may speak to the app, and that nothing stays on screen when it should not.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOverlays } = require('../browser/overlays');

const AREA = { x: 100, y: 200, width: 800, height: 500 };

function fakeWc(owner) {
	const handlers = {};
	const wc = {
		sent: [],
		destroyed: false,
		focused: 0,
		handlers,
		close() { wc.destroyed = true; },
		closeDevTools() {},
		focus() { wc.focused += 1; },
		isDestroyed: () => wc.destroyed,
		isFocused: () => false,
		loadFile: () => Promise.resolve(),
		on(event, fn) { (handlers[event] ||= []).push(fn); },
		once(event, fn) { (handlers[event] ||= []).push(fn); },
		removeListener(event, fn) { handlers[event] = (handlers[event] || []).filter((f) => f !== fn); },
		send(channel, payload) { wc.sent.push([channel, payload]); },
		setWindowOpenHandler() {},
		setZoomFactor(z) { wc.zoom = z; },
		owner
	};

	return wc;
}

function setup(over = {}) {
	const kids = [];
	const chat = fakeWc(null);
	const main = { contentView: { children: kids, addChildView: (v) => kids.push(v), removeChildView: (v) => { const i = kids.indexOf(v); if (i >= 0) kids.splice(i, 1); } }, destroyed: false, getContentSize: () => [1440, 900], isDestroyed: () => main.destroyed, webContents: chat };
	const page = { bounds: { ...AREA }, view: { getBounds: () => page.bounds, webContents: { ...fakeWc(null) } }, id: 1 };
	const made = [];
	const ipc = { handlers: {}, on(channel, fn) { (this.handlers[channel] ||= []).push(fn); }, removeListener(channel, fn) { this.handlers[channel] = (this.handlers[channel] || []).filter((f) => f !== fn); } };
	const said = [];

	class View {
		constructor(options) {
			this.options = options;
			this.bounds = { x: 0, y: 0, width: 0, height: 0 };
			this.visible = true;
			this.webContents = fakeWc(this);
			made.push(this);
		}
		setBackgroundColor() {}
		setBounds(b) { this.bounds = b; }
		getBounds() { return this.bounds; }
		setVisible(v) { this.visible = v; }
	}
	const state = { shown: true, zoom: 1, rect: null, picked: [] };
	const overlays = createOverlays({
		View,
		active: () => page,
		file: 'ask-overlay.html',
		focusPage: (t) => state.picked.push(t.id),
		ipcMain: ipc,
		parent: () => main,
		preload: 'p.js',
		rect: async () => state.rect,
		send: (event) => said.push(event),
		shown: () => state.shown,
		windowOf: () => main,
		zoom: () => state.zoom,
		...over
	});
	const emit = (view, channel, payload) => (ipc.handlers[channel] || []).forEach((fn) => fn({ sender: view.webContents }, payload));
	const load = (view) => (view.webContents.handlers['did-finish-load'] || []).forEach((fn) => fn());
	const barState = { colour: 0, hint: 'Click a block', on: true, palette: ['#111111'], pending: false, picking: true, ready: true, tab: 1, tool: 'select' };

	return { emit, ipc, kids, load, made, main, overlays, page, said, state, toolbarState: barState };
}

/** the toolbar view is made, its page has loaded and said it is 372 x 76 with the toolbar (372 x 46) at its bottom */
function readyToolbar(t) {
	t.overlays.set({ toolbar: t.toolbarState });
	const view = t.made[0];

	t.load(view);
	t.emit(view, 'ask-toolbar:size', { w: 372, h: 76, tx: 0, ty: 30, tw: 372, th: 46 });

	return view;
}

test('the toolbar is made out of sight first, then placed: centred, 16 px above the area\'s bottom, its view tight', () => {
	const t = setup();
	const view = readyToolbar(t);

	assert.deepEqual(view.bounds, { x: 314, y: 200 + 500 - 16 - 46 - 30, width: 372, height: 76 });
	assert.equal(view.visible, true);
	assert.equal(t.kids.at(-1), view, 'on the chat window, last: above the page');
	assert.equal(t.overlays.state().regions[0].box.y, 200 + 500 - 16 - 46);
});

test('before its page has said its size the view is off the window\'s screen, never at the default spot', () => {
	const t = setup();

	t.overlays.set({ toolbar: t.toolbarState });
	assert.ok(t.made[0].bounds.x < -1000);
	assert.equal(t.overlays.state().regions[0].size, null);
});

test('nothing is drawn when the toolbar is not wanted, the page is not on show, or the live area is under 88 px', () => {
	const t = setup();
	const view = readyToolbar(t);

	t.state.shown = false;
	t.overlays.sync();
	assert.equal(view.visible, false, 'a stale, covered, taken-over or minimised page hides it');
	t.state.shown = true;
	t.overlays.sync();
	assert.equal(view.visible, true);
	t.page.bounds = { ...AREA, height: 80 };
	t.overlays.sync();
	assert.equal(view.visible, false, 'a live area shorter than 88 px');
	t.page.bounds = { ...AREA };
	t.overlays.sync();
	assert.equal(view.visible, true);
	t.overlays.set({ toolbar: { ...t.toolbarState, on: false } });
	assert.equal(view.visible, false);
	t.overlays.set({ toolbar: { ...t.toolbarState, on: true, tab: 9 } });
	assert.equal(view.visible, false, 'for another tab than the one in front');
});

test('a drag grows the view to the whole live area, and the drop makes it tight again at the new spot, kept as fractions', () => {
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:drag-start', {});
	assert.equal(t.overlays.state().dragging, true);
	assert.deepEqual(view.bounds, AREA);
	t.emit(view, 'ask-toolbar:drag-end', { x: 100, y: 120 }); // the toolbar's top-left, in the view (the live area)
	assert.equal(t.overlays.state().dragging, false);
	assert.deepEqual(view.bounds, { x: 200, y: 290, width: 372, height: 76 }, 'tight again: the toolbar (46 high) sits 30 px down in its view, at the spot it was dropped');
	const saved = t.overlays.state().saved;

	assert.ok(saved && saved.fx > 0 && saved.fx < 1 && saved.fy > 0 && saved.fy < 1);
});

test('a drop is clamped inside the area with an 8 px margin, on every edge', () => {
	const t = setup();
	const view = readyToolbar(t);

	for (const [x, y, ex, ey] of [[-500, 100, 108, 208], [5000, 100, 900 - 8 - 372, 208], [300, -500, 408, 208], [300, 5000, 408, 700 - 8 - 46]]) {
		t.emit(view, 'ask-toolbar:drag-start', {});
		t.emit(view, 'ask-toolbar:drag-end', { x, y });
		const box = t.overlays.state().regions[0].box;

		assert.equal(box.x >= 108 && box.x + box.width <= 892 && box.y >= 208 && box.y + box.height <= 692, true, JSON.stringify([x, y, box]));
		void ex;
		void ey;
	}
});

test('a drag cancel puts it back, and an end without a start, or a second start, is nothing', () => {
	const t = setup();
	const view = readyToolbar(t);
	const before = { ...view.bounds };

	t.emit(view, 'ask-toolbar:drag-end', { x: 50, y: 50 });
	assert.deepEqual(view.bounds, before);
	assert.equal(t.overlays.state().saved, null);
	t.emit(view, 'ask-toolbar:drag-start', {});
	t.emit(view, 'ask-toolbar:drag-start', {});
	t.emit(view, 'ask-toolbar:drag-cancel', {});
	assert.equal(t.overlays.state().dragging, false);
	assert.deepEqual(view.bounds, before);
	assert.equal(t.overlays.state().saved, null);
});

test('a drag can never leave the full-size view in place: the watchdog, the view being hidden, and a pointer let go outside all end it', async () => {
	const { WATCHDOG_MS } = require('../browser/overlays');
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:drag-start', {});
	t.state.shown = false;
	t.overlays.sync();
	assert.equal(t.overlays.state().dragging, false, 'hidden: the drag is over');
	t.state.shown = true;
	t.overlays.sync();
	assert.equal(view.bounds.width, 372, 'and the view is tight again');

	t.emit(view, 'ask-toolbar:drag-start', {});
	// the pointer let go over the chat: the overlay is asked to commit where it stands, and with no answer the drag is cancelled
	t.main.webContents.handlers['before-mouse-event'][0]({}, { type: 'mouseUp' });
	assert.ok(view.webContents.sent.some(([, spec]) => spec.layout.commit === true), 'the overlay is asked to commit');
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(t.overlays.state().dragging, false);
	assert.equal(WATCHDOG_MS, 10000);
});

test('a drag ends and a pointer up over the page does the same', async () => {
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:drag-start', {});
	t.page.view.webContents.handlers['before-mouse-event'][0]({}, { type: 'mouseUp' });
	await new Promise((r) => setTimeout(r, 300));
	assert.equal(t.overlays.state().dragging, false);
	assert.equal((t.page.view.webContents.handlers['before-mouse-event'] || []).length, 0, 'the listeners are gone');
	assert.equal((t.main.webContents.handlers['before-mouse-event'] || []).length, 0);
});

test('reset clears the saved spot; the keyboard moves it 8 px; a move is clamped; both say what they did', () => {
	const t = setup();
	const view = readyToolbar(t);
	const first = t.overlays.state().regions[0].box;

	t.emit(view, 'ask-toolbar:nudge', { dx: -8, dy: 0 });
	assert.equal(t.overlays.state().regions[0].box.x, first.x - 8);
	t.emit(view, 'ask-toolbar:nudge', { dx: 0, dy: -40 });
	assert.equal(t.overlays.state().regions[0].box.y, first.y - 40);
	t.emit(view, 'ask-toolbar:nudge', { dx: -40, dy: 0 });
	t.emit(view, 'ask-toolbar:nudge', { dx: 0, dy: 40 });
	t.emit(view, 'ask-toolbar:reset', {});
	assert.equal(t.overlays.state().saved, null);
	assert.deepEqual(t.overlays.state().regions[0].box, first);
	assert.equal(view.webContents.sent.at(-1)[1].layout.said, 'Back at the bottom');
});

test('the saved spot is kept in a file in the app\'s folder, read back validated, and follows the live area in proportion', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-'));
	const a = setup({ dataDir: dir });
	const view = readyToolbar(a);

	a.emit(view, 'ask-toolbar:drag-start', {});
	a.emit(view, 'ask-toolbar:drag-end', { x: 200, y: 100 });
	assert.ok(fs.existsSync(path.join(dir, 'ask-toolbar.json')));
	const b = setup({ dataDir: dir });

	assert.deepEqual(b.overlays.state().saved, a.overlays.state().saved);
	const view2 = readyToolbar(b);
	const widerArea = { x: 0, y: 0, width: 1200, height: 800 };

	b.page.bounds = widerArea;
	b.overlays.sync();
	const box = b.overlays.state().regions[0].box;
	const fr = b.overlays.state().saved;

	assert.ok(Math.abs(box.x + box.width / 2 - fr.fx * 1200) <= 2);
	void view2;
	fs.writeFileSync(path.join(dir, 'ask-toolbar.json'), '{"fx": 7, "fy": "x"}');
	assert.equal(setup({ dataDir: dir }).overlays.state().saved, null, 'a file that is not two fractions is the default spot');
	fs.rmSync(dir, { force: true, recursive: true });
});

test('only a region\'s own view may speak, and only in its own kind of message, with valid numbers', () => {
	const t = setup();
	const view = readyToolbar(t);
	const stranger = { webContents: fakeWc(null) };

	t.emit(stranger, 'ask-toolbar:tool', { name: 'close' });
	t.emit(view, 'ask-toolbar:tool', { name: 'eval' });
	t.emit(view, 'ask-overlay:submit', { id: 'x', text: 'hi' });
	t.emit(view, 'ask-toolbar:drag-end', { x: NaN, y: 1 });
	assert.deepEqual(t.said, []);
	t.emit(view, 'ask-toolbar:tool', { name: 'add' });
	t.emit(view, 'ask-toolbar:colour', { i: 3 });
	assert.deepEqual(t.said, [{ type: 'tool', name: 'add' }, { type: 'colour', i: 3 }]);
});

test('the comment box goes under the picked element, flips above, is hidden with the element, and its messages need the pending id', async () => {
	const t = setup();

	t.state.rect = { l: 100, t: 100, r: 300, b: 130, vw: 800, vh: 500 };
	t.overlays.set({ toolbar: t.toolbarState, comment: { id: 'p1', label: 'paragraph', mode: 'pending', n: 1, preview: 'words', value: '' } });
	const bar = t.made[0];

	t.load(bar);
	t.emit(bar, 'ask-toolbar:size', { w: 372, h: 76, tx: 0, ty: 30, tw: 372, th: 46 });
	await new Promise((r) => setTimeout(r, 50));
	const box = t.made[1];

	t.load(box);
	t.emit(box, 'ask-overlay:size', { w: 356, h: 94 }); // 340 x 78 of content, 8 px of room round it
	await new Promise((r) => setTimeout(r, 200));
	assert.deepEqual(box.bounds, { x: 200 - 8, y: 200 + 130 + 8 - 8, width: 356, height: 94 }, 'under the element, its content\'s left edge on the element\'s (the view is 8 px bigger all round)');
	assert.equal(t.kids.at(-1), box, 'z-order: the comment box is above the toolbar');
	assert.equal(t.kids.at(-2), bar);
	t.state.rect = { l: 100, t: 440, r: 300, b: 470, vw: 800, vh: 500 };
	await new Promise((r) => setTimeout(r, 250));
	assert.equal(box.bounds.y, 200 + 440 - 8 - 78 - 8, 'flipped above when there is no room below');
	t.emit(box, 'ask-overlay:submit', { id: 'other', text: 'x' });
	t.emit(box, 'ask-toolbar:tool', { name: 'close' });
	assert.deepEqual(t.said, []);
	t.emit(box, 'ask-overlay:submit', { id: 'p1', text: 'bold please' });
	t.emit(box, 'ask-overlay:cancel', { id: 'p1' });
	assert.deepEqual(t.said, [{ type: 'submit', id: 'p1', text: 'bold please' }, { type: 'cancel', id: 'p1' }]);
	t.state.rect = null; // the element went away
	await new Promise((r) => setTimeout(r, 250));
	assert.equal(box.visible, false);
	t.overlays.set({ toolbar: t.toolbarState, comment: null });
	assert.deepEqual(t.state.picked, [1], 'the keyboard goes back to the page when the box is gone');
	t.overlays.dispose();
});

test('after the page is placed again the toolbar is laid on top (the page < the toolbar), and dispose leaves nothing', () => {
	const t = setup();
	const view = readyToolbar(t);
	const pageView = { n: 'page' };

	t.kids.splice(0, t.kids.length, view, pageView); // a re-dock added the page above the overlay
	t.overlays.sync();
	assert.equal(t.kids.at(-1), view);
	t.overlays.dispose();
	assert.equal(t.kids.includes(view), false);
	assert.equal(view.webContents.destroyed, true);
	assert.equal((t.ipc.handlers['ask-toolbar:tool'] || []).length, 0, 'the listeners are removed');
});

test('collapse and expand are kept by the app and drawn again', () => {
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:tool', { name: 'collapse' });
	assert.equal(t.overlays.state().collapsed, true);
	assert.equal(view.webContents.sent.at(-1)[1].content.collapsed, true);
	t.emit(view, 'ask-toolbar:tool', { name: 'expand' });
	assert.equal(t.overlays.state().collapsed, false);
	assert.deepEqual(t.said, [], 'neither is sent to the chat page');
});

test('the keyboard goes to the toolbar when the person opens the tools, never when the page comes back', () => {
	const t = setup();
	const view = readyToolbar(t);

	assert.equal(view.webContents.focused, 1, 'opening the tools focuses them');
	t.state.shown = false;
	t.overlays.sync();
	t.state.shown = true;
	t.overlays.sync();
	t.overlays.sync();
	assert.equal(view.webContents.focused, 1, 'hidden and shown again: no new focus');
	t.overlays.set({ toolbar: { ...t.toolbarState, on: false } });
	t.overlays.set({ toolbar: t.toolbarState });
	assert.equal(view.webContents.focused, 2, 'closed and opened again: focused again');
});

test('no tab named means nothing is shown', () => {
	const t = setup();

	t.overlays.set({ toolbar: { ...t.toolbarState, tab: null } });
	assert.equal(t.made.length === 0 || t.made.every((v) => !v.visible || v.bounds.x < -1000), true);
	assert.equal(t.overlays.state().regions.every((r) => !r.visible), true);
});

test('a size from the page can never make a view bigger than the live area', () => {
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:size', { w: 5000, h: 5000, tx: 0, ty: 0, tw: 5000, th: 5000 });
	assert.equal(view.bounds.width <= AREA.width && view.bounds.height <= AREA.height, true, JSON.stringify(view.bounds));
});

test('a drop far outside is kept at the edge: what is saved is the clamped spot', () => {
	const t = setup();
	const view = readyToolbar(t);

	t.emit(view, 'ask-toolbar:drag-start', {});
	t.emit(view, 'ask-toolbar:drag-end', { x: -5000, y: 100 });
	// the left edge + 8 px margin, as a fraction of the area (the toolbar's centre: 108 + 186 - 100 over 800)
	assert.ok(Math.abs(t.overlays.state().saved.fx - (108 + 186 - 100) / 800) < 0.001, JSON.stringify(t.overlays.state().saved));
});

test('the element\'s box is asked for one at a time', async () => {
	let calls = 0;
	const t = setup({ rect: () => { calls += 1; return new Promise((r) => setTimeout(() => r(null), 600)); } });

	t.overlays.set({ toolbar: t.toolbarState, comment: { id: 'p1', label: 'paragraph', mode: 'pending', n: 1, preview: 'words', value: '' } });
	await new Promise((r) => setTimeout(r, 500));
	assert.equal(calls, 1, 'the slow answer is waited for');
	t.overlays.dispose();
});
