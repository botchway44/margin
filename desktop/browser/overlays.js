// Margin's own overlay above the live page (docs/plans/browser-top-bar.md slice 2, floating-ask-input.md 3): the ask toolbar and the comment box next to a picked element, drawn by small native views of
// their own, never in the page. Each REGION is one view, TIGHT around what it draws (a view takes every click in its box, so a box bigger than its content would block the page); outside the boxes the
// page keeps every click and hover. A region has an id, a kind (toolbar, popover, and later menu), a box in the window, and content the page draws from plain data (ask-overlay.js); what it says back are
// a few messages that ask-overlay-ipc.js checks before anything is believed. This file knows nothing of the chat: `deps.send` carries what the person did to the chat page, and `set(state)` is what the chat
// page wants shown (ask-overlay-ipc.js readState). All of Electron comes in through `deps`, so the rules are tested with fake views (test/overlays.test.js).
//
// The toolbar is movable: the grip starts a drag in which the view grows to the WHOLE live area (so the pointer can never fall onto the page), the overlay page moves the toolbar, and a drop shrinks the view
// back to the tight box at the new spot. A drag ends on a pointer up in the overlay, the pointer let go over the chat or the page, the overlay losing focus, Escape, the view being hidden, or a 10 s watchdog:
// it can never leave the full-size view in place. The spot is kept in fractions of the live area, for the whole app, and re-clamped on every sync.
const fs = require('node:fs');
const path = require('node:path');
const { COLOURS, createDrag, readSend, readState } = require('./ask-overlay-ipc');
const place = require('./toolbar-place');
const { PAD } = require('./ask-overlay-core');

const WATCHDOG_MS = 10_000;
const RECT_MS = 120; // how often the picked element's box is asked for while its comment box is open (a scroll moves it)
const COMMIT_WAIT_MS = 250; // a drag ended outside the overlay: the overlay is asked to commit; it has this long to answer before the drag is cancelled
const TOOLBAR_CHANNELS = ['ask-toolbar:tool', 'ask-toolbar:colour', 'ask-toolbar:size', 'ask-toolbar:drag-start', 'ask-toolbar:drag-end', 'ask-toolbar:drag-cancel', 'ask-toolbar:reset', 'ask-toolbar:nudge'];
const POPOVER_CHANNELS = ['ask-overlay:submit', 'ask-overlay:cancel', 'ask-overlay:size'];

/** The toolbar's saved spot ({fx, fy} in 0..1, validated on read), one for the whole app. With no folder (a test's throwaway controller) it lives in memory. */
function createToolbarPref(dataDir) {
	const file = dataDir ? path.join(dataDir, 'ask-toolbar.json') : null;
	let saved = null;

	try {
		if (file) saved = place.readFractions(JSON.parse(fs.readFileSync(file, 'utf8')));
	} catch {
		saved = null;
	}

	return {
		get: () => saved,
		set(next) {
			saved = place.readFractions(next);
			if (!file) return saved;
			try {
				if (saved) {
					fs.mkdirSync(path.dirname(file), { recursive: true });
					fs.writeFileSync(file, JSON.stringify(saved), { mode: 0o600 });
				} else fs.rmSync(file, { force: true });
			} catch {
				/* the spot still holds for this run */
			}

			return saved;
		}
	};
}

/**
 * deps:
 *   View, ipcMain       the WebContentsView class and the main process's ipcMain
 *   file, preload       ask-overlay.html and its preload
 *   dataDir             where ask-toolbar.json lives (null: in memory)
 *   parent()            the chat window
 *   active()            the tab in front: { id, view } or null
 *   windowOf(tab)       the window the tab's page view is in, or null
 *   shown(tab)          the page is on screen in the panel and the person is not in the way (not stale, covered, taken over, minimised...)
 *   zoom()              the chat page's zoom factor
 *   send(event)         tells the chat page what the person did
 *   rect(tab, id)       the picked element's box in the page: { l, t, r, b, vw, vh } (page CSS px) or null
 *   focusPage(tab)      gives the keyboard back to the page (so its Escape works)
 *   reduced()           the system's "reduce motion"
 */
function createOverlays(deps) {
	const { View, ipcMain, file, preload, dataDir = null, parent, active, windowOf, shown, zoom, send, rect, focusPage = () => {}, onLog = () => {} } = deps;
	const pref = createToolbarPref(dataDir);
	const drag = createDrag();
	const regions = new Map(); // id -> { id, kind, view, size, bounds, key, visible }
	let desired = readState(null);
	let collapsed = false;
	let dragSpot = null; // the toolbar's top-left in window px while it is dragged
	let dragFrom = null; // where it was when the drag began (a cancel puts it back)
	let watchdog = null;
	let commitTimer = null;
	let rectTimer = null;
	let anchor = null; // the picked element's box in window px (null: unknown or off screen)
	let said = null; // the line the overlay reads out after a move or a reset (once)
	let focusToolbar = false;
	let focusComment = false;
	let hooks = [];
	let hadComment = null;
	let toolbarKey = '';

	const alive = (r) => r && r.view && !r.view.webContents.isDestroyed();

	function make(id, kind) {
		const view = new View({ webPreferences: { contextIsolation: true, nodeIntegration: false, preload, sandbox: true } });

		view.setBackgroundColor('#00000000');
		view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		view.webContents.on('will-navigate', (event) => event.preventDefault());
		view.webContents.on('devtools-opened', () => view.webContents.closeDevTools());
		view.webContents.loadFile(file, { query: { kind } }).catch((error) => onLog(`overlay: ${String(error.message).split('\n')[0]}`));
		view.setVisible(false);
		const region = { bounds: null, id, key: '', kind, loaded: false, size: null, view, visible: false };

		regions.set(id, region);
		// what is sent before its page has loaded is lost: it is drawn the moment the page is there
		view.webContents.once('did-finish-load', () => {
			region.loaded = true;
			region.key = '';
			sync();
		});

		return region;
	}

	const regionOf = (id, kind) => {
		const have = regions.get(id);

		return alive(have) ? have : make(id, kind);
	};

	function drop(id) {
		const r = regions.get(id);

		if (!r) return;
		regions.delete(id);
		try {
			const w = windowFor(r);

			if (w) w.contentView.removeChildView(r.view);
			if (alive(r)) r.view.webContents.close();
		} catch {
			/* gone already */
		}
	}

	/** A region that has not said its size yet: shown out of sight (off the window, on it, so it lays out) with its content, until its page reports how big it is. */
	function probe(r, content, layout, area) {
		render(r, content, layout);
		setBounds(r, { x: -20000, y: -20000, width: Math.max(300, Math.min(area.width, 1400)), height: 600 });
		if (!r.visible) {
			r.view.setVisible(true);
			r.visible = true;
		}
	}

	function windowFor(r) {
		const main = parent();

		return main && !main.isDestroyed() && main.contentView.children.includes(r.view) ? main : null;
	}

	function hideRegion(r) {
		if (!r) return;
		if (r.visible && alive(r)) r.view.setVisible(false);
		r.visible = false;
	}

	/** The chat page's wish, and the tab it is for, as long as the person is looking at that page. */
	function tabNow() {
		const t = active();

		if (!t || !desired.toolbar.on) return null;
		// no tab named is no tab: nothing is shown until the chat page says which tab the tools are for
		if (desired.toolbar.tab === null || desired.toolbar.tab !== t.id) return null;
		const w = windowOf(t);

		return w && w === parent() && shown(t) ? t : null;
	}

	/** The toolbar's box (window px) from what the overlay page reports, at the chat zoom. */
	const barSize = (r, f) => ({ width: r.size.tw * f, height: r.size.th * f });

	function currentSpot(area, size, f) {
		if (drag.active() && dragSpot) return dragSpot;

		return place.fromFractions(area, size, pref.get(), f);
	}

	function render(r, content, layout) {
		if (!alive(r) || !r.loaded) return;
		const spec = { content, kind: r.kind, layout };
		const key = JSON.stringify(spec);

		if (key === r.key) return;
		r.key = key;
		r.view.webContents.send('ask-overlay:render', spec);
	}

	/** A view is never bigger than the live area (+ the padding round its content): a wrong size from its page can not make one that swallows the clicks of the chat. */
	function setBounds(r, b, area) {
		const most = (v, cap) => (area ? Math.min(v, cap) : v);
		const next = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(1, Math.round(most(b.width, area ? area.width : 0))), height: Math.max(1, Math.round(most(b.height, area ? area.height : 0))) };
		const had = r.bounds;

		if (!had || had.x !== next.x || had.y !== next.y || had.width !== next.width || had.height !== next.height) {
			r.view.setBounds(next);
			r.bounds = next;
		}
	}

	/** Lays every region out again: the one place a view's box is set. Called for every change of state, size, spot, page and window, and by an idle timer. */
	function sync() {
		const main = parent();
		const t = tabNow();

		if (!main || main.isDestroyed() || !t) return hideAll();
		const area = t.view.getBounds();
		const f = zoom();

		if (!place.fits(area, f)) return hideAll();

		const touch = main.getContentSize()[0] / f < 1024;
		const bar = layoutToolbar(main, area, f, touch);

		layoutComment(main, area, f, touch, bar);
		raise(main);
		afterShow(t);
	}

	function hideAll() {
		for (const r of regions.values()) hideRegion(r);
		if (drag.active()) endDrag(false);
		focusToolbar = false; // the tools came back after being out of sight: they do not take the keys
	}

	function layoutToolbar(main, area, f, touch) {
		const r = regionOf('toolbar', 'toolbar');

		if (!alive(r)) return null;
		r.view.webContents.setZoomFactor(f);

		if (!r.size) {
			// not measured yet: it is drawn once, out of sight, so its page can say how big it is (a view that is not on a window does not lay out)
			probe(r, { ...desired.toolbar, collapsed }, { avail: Math.round(area.width / f - 16), dragging: false, room: { above: 200, below: 0 }, touch }, area);

			return null;
		}

		const size = barSize(r, f);
		const spot = currentSpot(area, size, f);
		const dragging = drag.active();
		const room = { above: Math.round((spot.y - area.y) / f - 8), below: Math.round((area.y + area.height - (spot.y + size.height)) / f - 8) };
		const layout = { avail: Math.round(area.width / f - 16), dragging, room, touch };

		if (dragging) {
			layout.x = Math.round((spot.x - area.x) / f);
			layout.y = Math.round((spot.y - area.y) / f);
		}

		if (said) layout.said = said;
		if (focusToolbar) layout.focus = true;
		const content = { ...desired.toolbar, collapsed };

		delete content.tab;
		render(r, content, layout);
		setBounds(r, dragging ? area : { x: spot.x - r.size.tx * f, y: spot.y - r.size.ty * f, width: r.size.w * f, height: r.size.h * f }, area);
		if (!r.visible) {
			r.view.setVisible(true);
			r.visible = true;
		}
		r.box = { x: spot.x, y: spot.y, width: size.width, height: size.height };
		said = null;

		return r.box;
	}

	function layoutComment(main, area, f, touch, bar) {
		const c = desired.comment;
		const r = regions.get('comment');

		if (!c || drag.active()) return void hideRegion(r);
		const reg = regionOf('comment', 'popover');

		if (!alive(reg) || !anchor) return void hideRegion(reg);
		reg.view.webContents.setZoomFactor(f);

		// a hair under what fits (the margin on both sides and the box's own border): rounding must never make the box wider than the room it is placed in
		const avail = Math.floor(area.width / f) - 18;

		if (!reg.size) return void probe(reg, c, { avail, focus: false, touch }, area);

		// drawn first (with the room there is now), so a box measured for a wider live area is measured again before it is placed
		render(reg, c, { avail, focus: focusComment, touch });
		const at = place.popoverPlace(area, anchor, barSize(reg, f), bar, f);

		if (!at) return void hideRegion(reg);
		setBounds(reg, { x: at.x - reg.size.tx * f, y: at.y - reg.size.ty * f, width: reg.size.w * f, height: reg.size.h * f }, area);
		if (!reg.visible) {
			reg.view.setVisible(true);
			reg.visible = true;
		}
		reg.box = { x: at.x, y: at.y, width: reg.size.tw * f, height: reg.size.th * f };
	}

	/** On the chat window, LAST, in this order (the page < the cursor < the toolbar < the comment box): a re-dock puts the page above them, and this lays them on top again. */
	function raise(main) {
		const order = ['toolbar', 'comment'].map((id) => regions.get(id)).filter((r) => alive(r) && r.visible);
		const kids = main.contentView.children;
		const tail = kids.slice(kids.length - order.length);

		if (order.length && order.every((r, i) => tail[i] === r.view)) return;
		for (const r of order) {
			if (kids.includes(r.view)) main.contentView.removeChildView(r.view);
			main.contentView.addChildView(r.view);
		}
	}

	function afterShow(t) {
		const now = Boolean(regions.get('toolbar')?.visible && regions.get('toolbar').size);

		const bar = regions.get('toolbar');

		if (focusToolbar && bar?.visible && bar.size && alive(bar)) {
			focusToolbar = false;
			if (!hadFocus('comment')) bar.view.webContents.focus();
		}

		const c = regions.get('comment');

		if (focusComment && c?.visible && c.size && alive(c)) {
			focusComment = false;
			c.view.webContents.focus();
		}

		// the comment box went away (added, cancelled, the pick dropped): the keyboard goes back to the page, so its Escape works
		const has = desired.comment ? desired.comment.id : null;

		if (hadComment !== null && has === null && now) focusPage(t);
		hadComment = has;
	}

	const hadFocus = (id) => {
		const r = regions.get(id);

		return Boolean(r && r.visible && alive(r) && r.view.webContents.isFocused());
	};

	// ---- the drag -------------------------------------------------------------------------------------

	function beginDrag() {
		const t = tabNow();
		const bar = regions.get('toolbar');

		if (!t || !bar?.box || !drag.start()) return;
		dragFrom = { x: bar.box.x, y: bar.box.y };
		dragSpot = { ...dragFrom };
		clearTimeout(watchdog);
		watchdog = setTimeout(() => endDrag(false), WATCHDOG_MS);
		watchdog.unref?.();
		// the pointer let go over the chat or over the page (outside the overlay) ends the drag too
		for (const wc of [main_wc(), t.view.webContents]) {
			if (!wc || wc.isDestroyed()) continue;
			const onMouse = (_event, input) => input && input.type === 'mouseUp' && askCommit();

			wc.on('before-mouse-event', onMouse);
			hooks.push(() => wc.isDestroyed() || wc.removeListener('before-mouse-event', onMouse));
		}
		sync();
	}

	const main_wc = () => {
		const m = parent();

		return m && !m.isDestroyed() ? m.webContents : null;
	};

	/** The pointer was released outside the overlay: the overlay page is asked to commit at its latest spot; with no answer in time the drag is cancelled. */
	function askCommit() {
		const bar = regions.get('toolbar');

		if (!drag.active() || !bar || !alive(bar)) return endDrag(false);
		bar.view.webContents.send('ask-overlay:render', { content: { ...desired.toolbar, collapsed }, kind: 'toolbar', layout: { avail: 0, commit: true, dragging: true } });
		bar.key = '';
		clearTimeout(commitTimer);
		commitTimer = setTimeout(() => endDrag(false), COMMIT_WAIT_MS);
		commitTimer.unref?.();
	}

	function endDrag(commit, spot) {
		const was = drag.end();

		clearTimeout(watchdog);
		clearTimeout(commitTimer);
		for (const off of hooks) off();
		hooks = [];

		if (!was) return;
		const t = active();
		const bar = regions.get('toolbar');

		if (commit && spot && t && bar?.size) {
			const area = t.view.getBounds();
			const f = zoom();
			const size = barSize(bar, f);
			const clamped = place.clampSpot(area, size, spot, f);
			const clear = place.nudgeClear(area, size, clamped, regions.get('comment')?.visible ? regions.get('comment').box : null, f);

			pref.set(place.toFractions(area, size, clear));
		}
		dragSpot = null;
		dragFrom = null;
		sync();
	}

	function nudge(dx, dy) {
		const t = tabNow();
		const bar = regions.get('toolbar');

		if (!t || !bar?.box || drag.active()) return;
		const area = t.view.getBounds();
		const f = zoom();
		const size = barSize(bar, f);
		const moved = place.clampSpot(area, size, { x: bar.box.x + dx * f, y: bar.box.y + dy * f }, f);
		const clear = place.nudgeClear(area, size, moved, regions.get('comment')?.visible ? regions.get('comment').box : null, f);

		pref.set(place.toFractions(area, size, clear));
		said = 'Moved';
		sync();
	}

	// ---- what the views say ----------------------------------------------------------------------------

	function senderRegion(event) {
		for (const r of regions.values()) if (alive(r) && r.view.webContents === event.sender) return r;

		return null;
	}

	function onMessage(event, channel, payload) {
		const r = senderRegion(event);

		if (!r) return;
		const toolbarChannel = TOOLBAR_CHANNELS.includes(channel);

		// a region only says what its own kind may say
		if ((r.kind === 'toolbar') !== toolbarChannel) return;
		const msg = readSend(channel, payload);

		if (!msg) return;

		switch (channel) {
			case 'ask-toolbar:size':
			case 'ask-overlay:size':
				r.size = channel === 'ask-toolbar:size' ? { h: msg.h, tw: msg.tw, th: msg.th, tx: msg.tx, ty: msg.ty, w: msg.w } : { h: msg.h, tw: Math.max(1, msg.w - 2 * PAD), th: Math.max(1, msg.h - 2 * PAD), tx: PAD, ty: PAD, w: msg.w };
				sync();
				break;
			case 'ask-toolbar:tool':
				if (msg.name === 'collapse' || msg.name === 'expand') {
					collapsed = msg.name === 'collapse';
					r.key = '';
					sync();
				} else {
					send({ type: 'tool', name: msg.name });
					if (msg.name === 'close') main_wc()?.focus();
				}
				break;
			case 'ask-toolbar:colour':
				send({ type: 'colour', i: msg.i });
				break;
			case 'ask-toolbar:drag-start':
				beginDrag();
				break;
			case 'ask-toolbar:drag-end': {
				const t = active();
				const area = t ? t.view.getBounds() : null;
				const f = zoom();

				endDrag(true, area ? { x: area.x + msg.x * f, y: area.y + msg.y * f } : null);
				break;
			}
			case 'ask-toolbar:drag-cancel':
				endDrag(false);
				break;
			case 'ask-toolbar:reset':
				pref.set(null);
				said = 'Back at the bottom';
				sync();
				break;
			case 'ask-toolbar:nudge':
				nudge(msg.dx, msg.dy);
				break;
			case 'ask-overlay:submit':
				if (desired.comment && desired.comment.id === msg.id) send({ type: 'submit', id: msg.id, text: msg.text });
				break;
			case 'ask-overlay:cancel':
				if (desired.comment && desired.comment.id === msg.id) send({ type: 'cancel', id: msg.id });
				break;
			default:
		}
	}

	const handlers = [...TOOLBAR_CHANNELS, ...POPOVER_CHANNELS].map((channel) => [channel, (event, payload) => onMessage(event, channel, payload)]);

	for (const [channel, fn] of handlers) ipcMain.on(channel, fn);

	// ---- the picked element's box ---------------------------------------------------------------------

	let polling = false; // one look at a time: a slow page never gets a second question on top of the first

	async function pollRect() {
		const t = active();
		const id = desired.comment && desired.comment.id;

		if (!t || !id || polling) return;
		polling = true;
		let box = null;

		try {
			const r = await rect(t, id);

			if (r && [r.l, r.t, r.r, r.b, r.vw].every((v) => typeof v === 'number' && Number.isFinite(v)) && r.vw > 0) {
				const area = t.view.getBounds();

				box = place.pageRectToWindow(r, area.width / r.vw, area);
			}
		} catch {
			box = null;
		} finally {
			polling = false;
		}

		const same = JSON.stringify(box) === JSON.stringify(anchor);

		if (desired.comment && desired.comment.id === id) {
			anchor = box;
			if (!same) sync();
		}
	}

	function watchRect() {
		const on = Boolean(desired.comment);

		if (on && !rectTimer) {
			rectTimer = setInterval(() => void pollRect(), RECT_MS);
			rectTimer.unref?.();
			void pollRect();
		} else if (!on && rectTimer) {
			clearInterval(rectTimer);
			rectTimer = null;
			anchor = null;
		}
	}

	// ---- what the chat page asks for --------------------------------------------------------------------

	function set(raw) {
		const next = readState(raw);
		const newComment = next.comment && (!desired.comment || desired.comment.id !== next.comment.id);

		const opened = next.toolbar.on && !desired.toolbar.on;

		desired = next;
		if (newComment) {
			focusComment = true;
			anchor = null;
		}
		if (!next.comment) focusComment = false;
		if (!next.toolbar.on) {
			collapsed = false;
			for (const r of regions.values()) hideRegion(r);
			if (drag.active()) endDrag(false);
		}
		// the keyboard goes to the toolbar only when the person opens the tools, never when the page comes back
		if (opened) focusToolbar = true;
		const key = JSON.stringify(next.toolbar);

		if (key !== toolbarKey) toolbarKey = key;
		watchRect();
		sync();

		return { ok: true };
	}

	function dispose() {
		for (const [channel, fn] of handlers) ipcMain.removeListener(channel, fn);
		clearInterval(rectTimer);
		clearTimeout(watchdog);
		clearTimeout(commitTimer);
		for (const off of hooks) off();
		hooks = [];
		for (const id of [...regions.keys()]) drop(id);
	}

	/** For the tests and the app's state(): every region's box, whether it is on a window, and the drag. */
	function state() {
		return {
			collapsed,
			dragging: drag.active(),
			regions: [...regions.values()].map((r) => ({ attached: Boolean(alive(r) && windowFor(r)), bounds: alive(r) ? r.view.getBounds() : null, box: r.box ?? null, id: r.id, kind: r.kind, size: r.size, visible: r.visible })),
			saved: pref.get(),
			wanted: desired
		};
	}

	return { dispose, hide: hideAll, set, state, sync, COLOURS };
}

module.exports = { WATCHDOG_MS, createOverlays, createToolbarPref };
