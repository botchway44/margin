// The agent's pointer in the live browser: a small native view (cursor.html) laid ABOVE the page view, so the person sees where the model acts.
//
// It is never in the page: the page cannot see it, change it, or paint it into a screenshot (the model's own capturePage is of the page view alone).
// The view has no preload, no IPC and no network, and is only ever given finite numbers (cursor-path.js). It is 56 px square, so the person's own pointer
// is blocked nowhere else. Only the glide is waited for (at most 180 ms, none with reduced motion); the click ripple never is, and a view that is
// missing, failed or slow lets the action go on without a cursor.
//
// All of Electron comes in through `deps`, so the rules are tested with fake views (test/cursor.test.js).
const { BOX, GLIDE_MAX_MS, boxAt, frames, glideMs, toWindow } = require('./cursor-path');

const SHOW_AFTER_MS = 1500; // the cursor stays this long after the last action, then goes
const SLOW_MS = GLIDE_MAX_MS; // a glide that has not finished by now (180 ms, the most any action is held up) is cut short: the pointer jumps and the action goes on

/**
 * deps:
 *   View        the WebContentsView class
 *   file        the cursor.html path
 *   enabled()   the person's setting (Settings > Tools), read for every action
 *   reduced()   the system's "reduce motion"
 *   host(tab)   the window the page view is in (null when it is on none)
 *   shown(tab)  true when the page is on screen and the person is not in the way (not frozen, stale, taken over, picking...)
 *   zoom(tab)   the page's zoom factor
 *   onLog(line)
 */
function createCursor(deps) {
	const { View, file, enabled, reduced, host, shown, zoom, onLog = () => {} } = deps;
	let view = null; // the one cursor view
	let on = null; // the window it is in
	let at = null; // the window point it last stood on
	let tip = { x: 0, y: 0 }; // where the point sits inside the box now
	let visible = false;
	let fade = null;
	let made = 0; // how many pointer views were ever made (the app's test counts them: more than one would be a leak)
	let lastTab = null; // the tab the pointer was last drawn for: the person's focus goes back to it

	const alive = () => view && !view.webContents.isDestroyed();
	const call = (code) => alive() && view.webContents.executeJavaScript(code).catch(() => {});

	function make() {
		if (alive()) return view;
		view = new View({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: true } });
		view.setBackgroundColor('#00000000');
		view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		view.webContents.on('will-navigate', (event) => event.preventDefault());
		made += 1;
		// The pointer is never the person's: ANY event on it (the mouse passing over, a wheel, a click, a key) takes it away at once. Focus goes back to the page only when the pointer view could
		// have taken it (a press or a context-menu click on it, a key while it has focus, or its own focus): a mouse merely passing over must never pull focus from the chat box.
		const toPage = () => {
			try {
				if (lastTab && !lastTab.view.webContents.isDestroyed()) lastTab.view.webContents.focus();
			} catch { /* the page is gone */ }
		};

		view.webContents.on('before-mouse-event', (_event, input) => {
			hide();
			if (input && (input.type === 'mouseDown' || input.type === 'contextMenu')) toPage();
		});
		view.webContents.on('before-input-event', () => {
			hide();
			if (view && view.webContents.isFocused()) toPage();
		});
		view.webContents.on('focus', () => {
			hide();
			toPage();
		});
		view.webContents.loadFile(file).catch((error) => onLog(`cursor: ${String(error.message).split('\n')[0]}`));
		on = null;

		return view;
	}

	/** On the window, and LAST in it (above the page view; below nothing the app adds later). */
	function raise(window) {
		if (!window || window.isDestroyed()) return false;
		make();
		const kids = window.contentView.children;

		if (on === window && kids[kids.length - 1] === view) return true;
		if (on && on !== window && !on.isDestroyed() && on.contentView.children.includes(view)) on.contentView.removeChildView(view);
		if (kids.includes(view)) window.contentView.removeChildView(view);
		window.contentView.addChildView(view);
		on = window;

		return true;
	}

	function detach() {
		if (on && !on.isDestroyed() && alive() && on.contentView.children.includes(view)) on.contentView.removeChildView(view);
		on = null;
	}

	function clearFade() {
		if (fade) clearTimeout(fade);
		fade = null;
	}

	/** Gone at once (taken over, a picture frozen, another tab, picking, the setting off...). The next action brings it back. */
	function hide() {
		clearFade();
		if (!visible) return;
		visible = false;
		at = null;
		call('hide()');
		if (alive()) view.setVisible(false);
	}

	/** Re-lay it on top after the page view was placed again (a re-dock puts the page above it); a hidden cursor stays where it is. */
	function sync(tab) {
		if (!visible || !alive()) return;
		const window = tab && host(tab);

		if (!window || !shown(tab)) return hide();
		raise(window);
	}

	function paint(box, mode, rect) {
		const r = rect ? [Math.round(rect.x - box.bounds.x), Math.round(rect.y - box.bounds.y), Math.round(rect.w), Math.round(rect.h)] : [0, 0, 0, 0];

		const args = [box.tip.x, box.tip.y, ...r, mode, reduced() ? 1 : 0].map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : JSON.stringify(v))).join(', ');
		tip = box.tip;
		call(`draw(${args})`);
	}

	/** The element's rectangle in the window, from its page rectangle (null when unknown or not on screen). */
	function rectIn(tab, rect, view_) {
		if (!rect || ![rect.x, rect.y, rect.w, rect.h].every((v) => typeof v === 'number' && Number.isFinite(v)) || !(rect.w > 0) || !(rect.h > 0)) return null;
		const f = zoom(tab);

		return { x: view_.x + (rect.x - rect.w / 2) * f, y: view_.y + (rect.y - rect.h / 2) * f, w: rect.w * f, h: rect.h * f };
	}

	/**
	 * The pointer goes to `point` (the page's CSS px; `rect` is the element's centre and size when known) and waits there. Awaits only the glide.
	 * Never throws: the caller carries on whatever happens here.
	 */
	async function glide(tab, point, rect = null) {
		try {
			if (!enabled() || !tab || tab.hidden || !shown(tab)) return hide();
			const window = host(tab);
			const page = tab.view.getBounds();
			const target = toWindow(point, zoom(tab), page);

			if (!window || !target.drawn) return hide();
			lastTab = tab;
			const box = boxAt(target, page);

			if (!box || !raise(window)) return hide();
			clearFade();
			const wasAt = visible && at ? at : target;
			const dist = Math.hypot(target.x - wasAt.x, target.y - wasAt.y);
			const ms = visible ? glideMs(dist, reduced()) : 0;
			const path = frames(wasAt, target, ms);

			view.setVisible(true);
			visible = true;
			let stopped = false; // set when the wait ends, so a cut-short glide's loop never repaints over the final position
			const run = (async () => {
				for (let i = 0; i < path.length; i++) {
					if (stopped || !visible || !shown(tab)) return;
					const step = boxAt(path[i], page);

					if (step) {
						view.setBounds(step.bounds);
						if (i === 0 || step.tip.x !== tip.x || step.tip.y !== tip.y) paint(step, 'move', null);
					}
					if (i < path.length - 1) await new Promise((r) => setTimeout(r, ms / path.length));
				}
			})();
			let timer;

			await Promise.race([run, new Promise((r) => { timer = setTimeout(r, SLOW_MS); })]);
			clearTimeout(timer);
			stopped = true;
			if (!visible || !shown(tab) || !enabled()) return hide();
			at = target;
			view.setBounds(box.bounds);
			paint(box, 'move', rectIn(tab, rect, page)); // it stays while the action runs: rest() starts the 1.5 s once the call is over
		} catch (error) {
			onLog(`cursor: ${String(error.message).split('\n')[0]}`);
			try { hide(); } catch { /* nothing more to do */ }
		}
	}

	/** Never awaited: the ring after the click (`mode` 'click') or on the field typed in ('type'), at the point the pointer stands on. */
	function pulse(tab, mode) {
		try {
			if (!visible || !at || !tab || !shown(tab) || !enabled()) return;
			const box = boxAt(at, tab.view.getBounds());

			if (!box) return;
			paint(box, mode === 'type' ? 'type' : 'click', null);
		} catch (error) {
			onLog(`cursor: ${String(error.message).split('\n')[0]}`);
		}
	}

	function arm() {
		clearFade();
		fade = setTimeout(hide, SHOW_AFTER_MS);
		fade.unref?.();
	}

	function dispose() {
		clearFade();
		visible = false;
		detach();
		if (alive()) view.webContents.close();
		view = null;
	}

	/** An action has finished (its settle and download wait included): the pointer stays its 1.5 s from now, not from when the click went in. */
	const rest = () => { if (visible) arm(); };

	/** Would the pointer be drawn for this tab now? (so the caller does not do extra work for nothing) */
	const wants = (tab) => Boolean(tab && enabled() && !tab.hidden && shown(tab));

	return {
		dispose,
		glide,
		hide,
		pulse,
		rest,
		sync,
		wants,
		/** For the tests and the app's state(): the cursor view's own rectangle and whether it is on a window. */
		state: () => ({ attached: Boolean(alive() && on && !on.isDestroyed() && on.contentView.children.includes(view)), bounds: alive() ? view.getBounds() : null, size: BOX, views: made, visible })
	};
}

module.exports = { SHOW_AFTER_MS, SLOW_MS, createCursor };
