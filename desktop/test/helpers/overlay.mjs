// The ONE way a desktop spec reaches Margin's overlay above the live page (desktop/browser/overlays.js): the ask toolbar and the comment box are native views, so a spec cannot find them with the
// chat page's locators. This finds the view's web contents by its address (`ask-overlay.html?kind=toolbar|popover`), reads it, and drives it with REAL input events (sendInputEvent at the centre of a
// button, key events to the focused field), the way a person's hand reaches it. State is read from the app (`overlayState`: every region's box, visibility, the drag, the saved spot).
import { inApp } from './window.mjs';

const FIND = (kind) => `const v = webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes('ask-overlay.html') && c.getURL().includes('kind=${kind}')); if (!v) return { missing: true }; const vw = main.contentView.children.find((c) => c.webContents === v);`;

/** Runs an expression in an overlay view's page and gives its value ({ missing: true } when there is no such view). */
export async function ovEval(app, kind, expression) {
	return inApp(app, `${FIND(kind)} return await v.executeJavaScript(${JSON.stringify(expression)});`);
}

/** How many pixels the overlay view really paints (opaque ones), from its own capture: a view whose page never ran its script paints none. */
export async function ovPainted(app, kind) {
	return inApp(app, `${FIND(kind)} const img = await v.capturePage(); const px = img.toBitmap(); let solid = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 200) solid++; return { solid, w: img.getSize().width };`);
}

/** An element's box in the view, in CSS px, or null. */
export async function ovBox(app, kind, testid) {
	const r = await ovEval(app, kind, `(() => { const e = document.querySelector('[data-testid="${testid}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, disabled: Boolean(e.disabled) }; })()`);

	return r && !r.missing ? r : null;
}

export const ovHas = async (app, kind, testid) => Boolean(await ovBox(app, kind, testid));

export async function ovText(app, kind, testid) {
	const r = await ovEval(app, kind, `(() => { const e = document.querySelector('[data-testid="${testid}"]'); return e ? e.textContent : null; })()`);

	return r && !r.missing ? r : null;
}

export async function ovAttr(app, kind, testid, name) {
	const r = await ovEval(app, kind, `(() => { const e = document.querySelector('[data-testid="${testid}"]'); return e ? e.getAttribute(${JSON.stringify(name)}) : null; })()`);

	return r && !r.missing ? r : null;
}

/** A real mouse click at an element's centre (view px = CSS px x the view's zoom). */
export async function ovClick(app, kind, testid, { double = false } = {}) {
	const b = await ovBox(app, kind, testid);

	if (!b) throw new Error(`overlay ${kind}: no ${testid}`);

	return inApp(app, `${FIND(kind)} const z = v.getZoomFactor(); const x = Math.round((a[0] + a[2] / 2) * z); const y = Math.round((a[1] + a[3] / 2) * z); const n = a[4] ? 2 : 1;
		v.sendInputEvent({ type: 'mouseMove', x, y });
		for (let i = 1; i <= n; i++) { v.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: i }); v.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: i }); }
		return true;`, b.x, b.y, b.width, b.height, double);
}

/** One real key (press and release) to the view that has the keyboard. */
export async function ovKey(app, kind, key, modifiers = []) {
	return inApp(app, `${FIND(kind)} v.focus(); v.sendInputEvent({ type: 'keyDown', keyCode: a[0], modifiers: a[1] }); v.sendInputEvent({ type: 'keyUp', keyCode: a[0], modifiers: a[1] }); return true;`, key, modifiers);
}

/** Typed text into the focused field of the view. */
export async function ovType(app, kind, text) {
	return inApp(app, `${FIND(kind)} await v.insertText(a[0]); return true;`, text);
}

/**
 * A drag with the real mouse on an element: down at its centre, then a move to each point, then (unless `release: false`) up at the last one. A point is an offset from where the pointer went down,
 * in CSS px of the chat (offset x zoom = window px). The pointer is a point in the WINDOW: each event is sent to the view in the view's own coordinates at that moment, so a view that grows
 * to the whole live area under the pointer (the toolbar's drag) still gets the right ones.
 */
export async function ovDrag(app, kind, testid, offsets, { release = true } = {}) {
	const b = await ovBox(app, kind, testid);

	if (!b) throw new Error(`overlay ${kind}: no ${testid}`);

	return inApp(app, `${FIND(kind)} const z = v.getZoomFactor(); const send = (type, p, extra = {}) => { const vb = vw.getBounds(); v.sendInputEvent({ type, x: Math.round(p.x - vb.x), y: Math.round(p.y - vb.y), button: 'left', clickCount: 1, ...extra }); };
		const vb0 = vw.getBounds(); const start = { x: vb0.x + Math.round((a[0] + a[2] / 2) * z), y: vb0.y + Math.round((a[1] + a[3] / 2) * z) };
		send('mouseMove', start); send('mouseDown', start);
		let last = start;
		for (const o of a[4]) { last = { x: start.x + Math.round(o.x * z), y: start.y + Math.round(o.y * z) }; send('mouseMove', last, { modifiers: ['leftButtonDown'] }); await new Promise((r) => setTimeout(r, 40)); }
		if (a[5]) send('mouseUp', last);
		globalThis.__ovLast = last;
		return true;`, b.x, b.y, b.width, b.height, offsets, release);
}

/** Lets go of a drag that was held (release: false): over the overlay itself, over the chat window, or over the page view; `at` is the window point (default: where the drag was left). */
export async function ovRelease(app, over = 'overlay', at = null) {
	return inApp(app, `const find = (k) => webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes('ask-overlay.html') && c.getURL().includes('kind=toolbar'));
		const target = a[0] === 'chat' ? main.webContents : a[0] === 'page' ? main.contentView.children.map((c) => c.webContents).find((c) => c && /127\\.0\\.0\\.1/.test(c.getURL())) : find();
		const view = a[0] === 'chat' ? { x: 0, y: 0 } : a[0] === 'page' ? main.contentView.children.find((c) => c.webContents === target).getBounds() : find() && main.contentView.children.find((c) => c.webContents === find()).getBounds();
		const p = a[1] || globalThis.__ovLast || { x: 0, y: 0 };
		target.sendInputEvent({ type: 'mouseUp', x: Math.round(p.x - view.x), y: Math.round(p.y - view.y), button: 'left', clickCount: 1 }); return true;`, over, at);
}

/** The app's own account of every overlay region (the chat page asks the desktop app: `overlayState`). */
export const overlayState = (page) => page.evaluate(() => window.desktop.browser.run('overlayState'));

/** The comment box's mode ('idle' when none) and whether picking is on, as the chat page asked the overlay to show them. */
export async function pickState(page) {
	const s = await overlayState(page);

	return { mode: s.wanted?.comment ? s.wanted.comment.mode : 'idle', picking: Boolean(s.wanted?.toolbar?.picking), on: Boolean(s.wanted?.toolbar?.on), comment: s.wanted?.comment ?? null };
}

/** The toolbar is on screen (the app says so), as a person would see it. */
export async function toolbarUp(page) {
	const s = await overlayState(page);

	return s.regions.some((r) => r.id === 'toolbar' && r.visible && r.size);
}

/** Waits (at most `ms`) for the toolbar to be on screen, or, with `false`, gone. */
export async function waitToolbar(page, up = true, ms = 8000) {
	const end = Date.now() + ms;

	while (Date.now() < end) {
		if ((await toolbarUp(page)) === up) return true;

		await new Promise((r) => setTimeout(r, 120));
	}

	return false;
}

/** Presses a tool of the toolbar: on the bar, or (a narrow panel folds the lesser ones) in its ... menu. `name`: select, area, draw, shape, text. */
export async function ovTool(app, name) {
	if (await ovBox(app, 'toolbar', `ov-tool-${name}`)) return ovClick(app, 'toolbar', `ov-tool-${name}`);

	if (!(await ovBox(app, 'toolbar', 'ov-more-menu'))) await ovClick(app, 'toolbar', 'ov-more');
	for (let i = 0; i < 30 && !(await ovBox(app, 'toolbar', `ov-more-${name}`)); i++) await new Promise((r) => setTimeout(r, 100));

	return ovClick(app, 'toolbar', `ov-more-${name}`);
}
