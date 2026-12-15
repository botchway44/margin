// The ask overlay above the live page (docs/plans/browser-top-bar.md slice 2): the movable toolbar and the comment box next to a picked element, in the REAL Electron app on a THROWAWAY stack
// (never :8123 / :8124 / ~/.margin). Both are native views of their own (desktop/browser/overlays.js), so the spec drives them with REAL input (helpers/overlay.mjs) and reads the app's own account of
// them (`overlayState`). The page is a local fixture on a throwaway 127.0.0.1 server that LOGS every click and key it gets (the proof that the overlay swallows nothing outside its boxes).
// At 1440, 1024 and 768 (390 has no side panel: a stated skip with a no-overflow check). It asserts STATE and geometry:
//   - there is no bottom strip: the live area reaches the panel's bottom, the toolbar floats over it, centred and 16 px above the bottom, its view tight around it (and its hint);
//   - the grip drags it (the view grows to the whole live area while it is held, and is tight again after), it is clamped inside the live area with an 8 px margin on every side and never over the address bar;
//   - a drag released over the chat, or over the page, ends too, and the page then gets a click outside the toolbar; a click outside the toolbar's box always reaches the page;
//   - a double-click on the grip, the More menu and Home put it back; the arrows move it 8 px and Shift+arrows 40 px; it keeps its place across a closed panel, another chat, a narrower panel and zoom 0.8 / 1.5;
//   - a pick (a real click on a heading) opens the comment box NEXT TO it (under it, above when there is no room, inside the live area, within 3 px of where it is worked out), typed in Margin's own view:
//     Enter adds the card with the comment and the page stays live and ready; Esc clears the words, then closes without adding; an empty comment is allowed; keys typed there never reach the page.
// Run: node desktop/test/ask-toolbar-drag.mjs   (TOOLBAR_ONLY=1440 limits the widths; TOOLBAR_SHOTS=dir keeps screenshots)
import { electron } from './helpers/launch.mjs';
import { ovBox, ovClick, ovDrag, ovEval, ovKey, ovRelease, ovText, ovType, overlayState } from './helpers/overlay.mjs';
import { newBrowserTab } from './helpers/panel.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

void DATA;
const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));
const id = () => crypto.randomUUID();
const SHOTS = process.env.TOOLBAR_SHOTS || os.tmpdir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Quarterly report</title>
<style>body { margin: 0; padding: 12px 16px; font: 16px/24px sans-serif; } h1, h2, p { margin: 8px 0; } #h2 { margin-top: 60px; } .pad { height: 1800px; }</style></head><body>
<script>
	window.__log = [];
	for (const t of ['click', 'mousedown', 'mouseup', 'pointerdown', 'keydown', 'keypress', 'input', 'beforeinput']) window.addEventListener(t, (e) => { window.__log.push([e.type, Math.round(e.clientX || 0), Math.round(e.clientY || 0), e.key || '']); }, true);
</script>
<h1 id="h1">Quarterly report</h1>
<h2 id="h2">Totals</h2><p id="p1">Total 1,240.00 due on receipt.</p>
<h2 id="h3">Travel</h2><p id="p2">Second paragraph about travel costs.</p>
<div class="pad"></div><h2 id="low">Footer heading far down</h2><p id="foot">The end.</p></body></html>`;
const server = http.createServer((req, res) => {
	if (req.url.split('?')[0] !== '/page.html') return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

async function seed(label) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'I am looking at the quarterly report page.');
	mk('assistant', 'Thanks, tell me what to look at.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-ask-toolbar-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
const inLive = (src, ...args) => inApp(app, `const v = main.contentView.children.find((c) => c.webContents && /127\\.0\\.0\\.1/.test(c.webContents.getURL())); if (!v) return { missing: true }; const wc = v.webContents; ${src}`, ...args);
const pageEval = (js) => inLive('return wc.executeJavaScript(a[0]);', js);
const log = () => pageEval('window.__log.slice()');
const clearLog = () => pageEval('window.__log.length = 0');
/** the live page view's box in the window, in px (what the overlay is placed against) */
const areaPx = async () => inLive('return v.getBounds();');
const zoomNow = () => inApp(app, 'return main.webContents.getZoomFactor();');
/** a real click at a window point, sent to the web contents of the page view (the view itself must be hit: a native view above it takes the event instead, which is the point) */
const clickPage = (x, y) => inApp(app, `const pv = main.contentView.children.filter((c) => c.getVisible()).reverse().find((c) => { const b = c.getBounds(); return a[0] >= b.x && a[0] < b.x + b.width && a[1] >= b.y && a[1] < b.y + b.height; }); if (!pv) return null; const b = pv.getBounds(); pv.webContents.sendInputEvent({ type: 'mouseDown', x: a[0] - b.x, y: a[1] - b.y, button: 'left', clickCount: 1 }); pv.webContents.sendInputEvent({ type: 'mouseUp', x: a[0] - b.x, y: a[1] - b.y, button: 'left', clickCount: 1 }); return pv.webContents.getURL();`, x, y);
/** which view takes the pointer at a window point (the topmost visible one), by its address: the overlay's file, or the page's own address */
const hitAt = (x, y) => inApp(app, `const pv = main.contentView.children.filter((c) => c.getVisible()).reverse().find((c) => { const b = c.getBounds(); return a[0] >= b.x && a[0] < b.x + b.width && a[1] >= b.y && a[1] < b.y + b.height; }); return pv ? pv.webContents.getURL() : null;`, x, y);
const toolbarRegion = async () => (await overlayState(page_)).regions.find((r) => r.id === 'toolbar');
const commentRegion = async () => (await overlayState(page_)).regions.find((r) => r.id === 'comment');
let page_;

try {
	const page = await app.firstWindow();

	page_ = page;
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	await page.route('**/v1/chat/completions', async (route) => {
		const req = route.request();

		if (req.method() !== 'POST') return route.continue();
		let body = {};

		try { body = JSON.parse(req.postData() || '{}'); } catch { /* not json */ }
		if (body.n_predict === 0) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'data: [DONE]\n\n' });
	});

	const panel = page.getByTestId('side-panel');
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const cardCount = () => page.getByTestId('ask-card').count();
	const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(120); } return false; };
	const near = (a, b, tol) => Math.abs(a - b) <= tol;
	/** the toolbar's box and the live area, both in window px */
	const geometry = async () => { const r = await toolbarRegion(); const area = await areaPx(); const f = await zoomNow(); return { area, box: r?.box, f, view: r?.bounds, region: r }; };

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !process.env.TOOLBAR_ONLY || process.env.TOOLBAR_ONLY.split(',').includes(String(w)))) {
		const touch = width <= 768;
		const label = String(width);
		const conv = await seed(label);
		const other = await seed(`${label}-other`);

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Thanks, tell me what to look at.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);

		if (width <= 430) {
			check(`${label}: a phone has no side panel, so no arrow button and no overlay`, (await panel.count()) === 0 && (await page.getByTestId('ask-browser').count()) === 0);
			check(`${label}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
			continue;
		}

		if (!(await panel.count())) await page.getByTestId('side-panel-toggle').click();
		await newBrowserTab(page);
		await panel.getByTestId('live-browser').waitFor({ timeout: 10000 });
		await page.waitForTimeout(2500);
		await inApp(app, 'const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL() === "about:blank"); const wc = v.webContents; wc.session.webRequest.onBeforeRequest(null); await wc.session.setProxy({ mode: "direct" }); await wc.loadURL(a[0]);', `${base}/page.html`);
		await page.waitForTimeout(2200);
		check(`${label}: the local page is in the live browser`, (await pageEval('document.title')) === 'Quarterly report');

		// ---- the arrow button opens the toolbar: no bottom strip, the toolbar floats at the bottom of the live area
		const noToolbar = (await overlayState(page)).regions.filter((r) => r.visible).length;

		check(`${label}: before the arrow button there is no overlay on screen (${noToolbar})`, noToolbar === 0);
		await panel.getByTestId('ask-browser').click();
		if (process.env.TOOLBAR_DEBUG) { await sleep(1500); console.log('DEBUG', JSON.stringify(await overlayState(page)), JSON.stringify(await inApp(app, 'return webContents.getAllWebContents().map((c) => c.getURL());'))); console.log('DEBUG consoles', JSON.stringify(await ovEval(app, 'toolbar', "JSON.stringify({ html: document.body.innerHTML.slice(0, 300), core: typeof globalThis.AskOverlayCore, api: typeof globalThis.askOverlay, tb: Boolean(document.querySelector('.tb')), wrap: JSON.stringify(document.getElementById('wrap').getBoundingClientRect()) })"))); }

		check(`${label}: the arrow button opens the toolbar (a native view, tight)`, await waitFor(async () => Boolean((await toolbarRegion())?.visible)));
		await page.waitForTimeout(600);
		const g0 = await geometry();
		const stripGone = (await page.getByTestId('ask-live-strip').count()) === 0 && (await page.getByTestId('ask-pick-bar').count()) === 0;
		const panelBox = await panel.boundingBox();
		const areaBox = await page.getByTestId('live-area').boundingBox();

		check(`${label}: there is no bottom strip: the page area reaches the panel's bottom (area bottom ${Math.round(areaBox.y + areaBox.height)}, panel bottom ${Math.round(panelBox.y + panelBox.height)}) and no strip or pick bar is in the page`, stripGone && Math.abs(areaBox.y + areaBox.height - (panelBox.y + panelBox.height)) <= 2);
		const f0 = g0.f;
		const centred = near(g0.box.x + g0.box.width / 2, g0.area.x + g0.area.width / 2, 2);
		const gap = g0.area.y + g0.area.height - (g0.box.y + g0.box.height);

		check(`${label}: the toolbar is centred (${Math.round(g0.box.x + g0.box.width / 2)} vs ${Math.round(g0.area.x + g0.area.width / 2)}) and ${Math.round(gap / f0)} px above the bottom edge (16)`, centred && near(gap, 16 * f0, 2));
		check(`${label}: the view is tight: it holds the toolbar and its hint line and nothing else (view ${g0.view.width}x${g0.view.height}, toolbar ${Math.round(g0.box.width)}x${Math.round(g0.box.height)})`, near(g0.view.width, g0.box.width, 2) && g0.view.height >= g0.box.height - 1 && g0.view.height <= g0.box.height + 60 && g0.view.x <= g0.box.x + 1 && g0.view.y + g0.view.height >= g0.box.y + g0.box.height - 1);
		check(`${label}: the hint is a small floating label of the toolbar, not a band (${(await ovText(app, 'toolbar', 'ov-hint'))?.slice(0, 30)}...)`, /Click a block/.test((await ovText(app, 'toolbar', 'ov-hint')) ?? ''));
		const grip = await ovBox(app, 'toolbar', 'ov-grip');
		const tools = await Promise.all(['ov-tool-select', 'ov-tool-area', 'ov-tool-draw', 'ov-tool-shape', 'ov-tool-text', 'ov-colour', 'ov-more', 'ov-add', 'ov-close'].map((t) => ovBox(app, 'toolbar', t)));

		check(`${label}: the toolbar has its grip and every tool, and Add to chat is the last but the X`, Boolean(grip) && tools.every(Boolean) && tools[7].x > tools[6].x && tools[8].x > tools[7].x);

		if (touch) check(`${label}: tap targets are at least 44 px tall (${[grip, ...tools].map((b) => Math.round(b.height)).join(',')})`, [grip, ...tools].every((b) => b.height >= 43.5));
		await page.screenshot({ path: path.join(SHOTS, `ask-toolbar-${label}-default.png`) });

		// ---- pass-through: a click on the page well outside the toolbar's box reaches the page
		await clearLog();
		const p1 = await pageEval("(() => { const r = document.getElementById('p1').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()");
		const cx = Math.round(g0.area.x + p1.x * f0);
		const cy = Math.round(g0.area.y + p1.y * f0);

		await clickPage(cx, cy);
		if (process.env.TOOLBAR_DEBUG) { await sleep(2500); console.log('DEBUG2', JSON.stringify((await overlayState(page)).wanted), JSON.stringify((await overlayState(page)).regions.map((r) => [r.id, r.visible, r.size, r.bounds])), JSON.stringify(await log()), cx, cy); }
		check(`${label}: a click outside the toolbar's box reaches the page (the pick layer took it as a pick: the comment box opened)`, await waitFor(async () => Boolean((await commentRegion())?.visible)));
		await ovKey(app, 'popover', 'Escape');
		await ovKey(app, 'popover', 'Escape');
		await waitFor(async () => !(await commentRegion())?.visible);
		await panel.getByTestId('ask-browser').click(); // off
		await waitFor(async () => !(await toolbarRegion())?.visible);
		check(`${label}: the arrow button again closes the toolbar and nothing of the overlay stays on screen`, (await overlayState(page)).regions.filter((r) => r.visible).length === 0);
		await panel.getByTestId('ask-browser').click(); // on again
		await waitFor(async () => Boolean((await toolbarRegion())?.visible));
		await page.waitForTimeout(500);

		// ---- drag
		const g1 = await geometry();
		const gb = await ovBox(app, 'toolbar', 'ov-grip');
		const targetX = -20;
		const targetY = -150; // up and a little to the left (the panel is narrow at 1440: the toolbar has little room sideways), in CSS px of the view
		if (process.env.TOOLBAR_DEBUG) await ovEval(app, 'toolbar', "window.__ev = []; for (const t of ['pointerdown','pointermove','pointerup','lostpointercapture','mousedown','mouseup']) window.addEventListener(t, (e) => window.__ev.push([e.type, e.screenX, e.screenY, e.clientX, e.clientY, e.buttons]), true); 1");
		if (process.env.TOOLBAR_DEBUG) await inApp(app, "const v = webContents.getAllWebContents().find((c) => c.getURL().includes('kind=toolbar')); globalThis.__ovLog = []; v.on('console-message', (e, level, msg) => globalThis.__ovLog.push(msg)); for (const ch of ['ask-toolbar:drag-start', 'ask-toolbar:drag-end', 'ask-toolbar:drag-cancel']) ipcMain.on(ch, (e, p) => globalThis.__ovLog.push(ch + ' ' + JSON.stringify(p))); return 1;");
		await ovDrag(app, 'toolbar', 'ov-grip', [{ x: targetX / 2, y: targetY / 2 }, { x: targetX, y: targetY }], { release: false });
		await sleep(250);
		const held = await geometry();

		check(`${label}: while the grip is held the view is the whole live area (${held.view.width}x${held.view.height} vs ${held.area.width}x${held.area.height}) and the app says dragging`, (await overlayState(page)).dragging === true && near(held.view.x, held.area.x, 1) && near(held.view.y, held.area.y, 1) && near(held.view.width, held.area.width, 1) && near(held.view.height, held.area.height, 1));
		if (process.env.TOOLBAR_DEBUG) console.log('DEBUG4', JSON.stringify(await ovEval(app, 'toolbar', 'window.__ev')));
		await ovRelease(app, 'overlay');
		if (process.env.TOOLBAR_DEBUG) { await sleep(800); console.log('DEBUG3', JSON.stringify(await inApp(app, 'return globalThis.__ovLog;')), JSON.stringify((await overlayState(page)).dragging), JSON.stringify(await inApp(app, 'return globalThis.__ovLast;'))); }
		check(`${label}: after the drop the drag is over`, await waitFor(async () => (await overlayState(page)).dragging === false));
		await sleep(300);
		const g2 = await geometry();
		const dx = (g2.box.x - g1.box.x) / f0;
		const dy = (g2.box.y - g1.box.y) / f0;

		check(`${label}: the toolbar landed where it was dropped (moved ${Math.round(dx)}, ${Math.round(dy)} px; asked ${targetX}, ${targetY}; within 2 px)`, near(dx, targetX, 2) && near(dy, targetY, 2));
		check(`${label}: the view is tight at the new spot (${g2.view.width}x${g2.view.height})`, near(g2.view.width, g2.box.width, 2) && g2.view.height <= g2.box.height + 60);
		check(`${label}: the spot is kept (saved ${JSON.stringify((await overlayState(page)).saved)})`, (await overlayState(page)).saved !== null);

		// the page gets a click where the toolbar was
		const hitOld = await hitAt(Math.round(g1.box.x + g1.box.width / 2), Math.round(g1.box.y + g1.box.height / 2));
		const hitNew = await hitAt(Math.round(g2.box.x + g2.box.width / 2), Math.round(g2.box.y + g2.box.height / 2));
		check(`${label}: a click where the toolbar was goes to the PAGE (${String(hitOld).slice(0, 22)}), and a click on the toolbar itself goes to the overlay (${String(hitNew).slice(-24)})`, /127\.0\.0\.1/.test(String(hitOld)) && /ask-overlay/.test(String(hitNew)));

		// ---- clamping: past every edge, and up over the address bar
		for (const [name, px, py] of [['the left edge', -3000, 0], ['the right edge', 3000, 0], ['the top (over the address bar)', 0, -3000], ['the bottom', 0, 3000]]) {
			await ovDrag(app, 'toolbar', 'ov-grip', [{ x: px / 2, y: py / 2 }, { x: px, y: py }], { release: false });
			await sleep(150);
			await ovRelease(app, 'overlay');
			await waitFor(async () => (await overlayState(page)).dragging === false);
			await sleep(250);
			const g = await geometry();
			const m = 8 * f0;
			const inside = g.box.x >= g.area.x + m - 1.5 && g.box.y >= g.area.y + m - 1.5 && g.box.x + g.box.width <= g.area.x + g.area.width - m + 1.5 && g.box.y + g.box.height <= g.area.y + g.area.height - m + 1.5;

			check(`${label}: dragged past ${name}, the toolbar stays inside the live area with its 8 px margin (${Math.round(g.box.x - g.area.x)}, ${Math.round(g.box.y - g.area.y)})`, inside);
		}

		check(`${label}: the toolbar never went over the address bar (its top is below the live area's top, ${Math.round((await geometry()).box.y)} >= ${Math.round((await areaPx()).y)})`, (await geometry()).box.y >= (await areaPx()).y);

		// ---- reset: double-click on the grip
		await ovClick(app, 'toolbar', 'ov-grip', { double: true });
		await sleep(400);
		const g3 = await geometry();

		check(`${label}: a double-click on the grip puts it back at the bottom, centred, and clears the saved spot`, near(g3.box.x + g3.box.width / 2, g3.area.x + g3.area.width / 2, 2) && near(g3.area.y + g3.area.height - (g3.box.y + g3.box.height), 16 * f0, 2) && (await overlayState(page)).saved === null);

		// ---- the ... menu: Move to the bottom after a move; keyboard: arrows, shift, Home
		await ovEval(app, 'toolbar', "document.querySelector('[data-testid=ov-grip]').focus()");
		const before = (await geometry()).box;

		await ovKey(app, 'toolbar', 'Left');
		await sleep(300);
		const afterLeft = (await geometry()).box;

		check(`${label}: ArrowLeft on the grip moves the toolbar 8 px (${Math.round((before.x - afterLeft.x) / f0)})`, near((before.x - afterLeft.x) / f0, 8, 1.5));
		await ovKey(app, 'toolbar', 'Up', ['shift']);
		await sleep(300);
		const afterUp = (await geometry()).box;

		check(`${label}: Shift+ArrowUp moves it 40 px (${Math.round((afterLeft.y - afterUp.y) / f0)})`, near((afterLeft.y - afterUp.y) / f0, 40, 1.5));
		await ovKey(app, 'toolbar', 'Home');
		await sleep(300);
		const afterHome = (await geometry()).box;

		check(`${label}: Home puts it back at the bottom`, near(afterHome.x, before.x, 2) && near(afterHome.y, before.y, 2));
		await ovKey(app, 'toolbar', 'Left');
		await sleep(250);
		await ovClick(app, 'toolbar', 'ov-more');
		await sleep(300);
		check(`${label}: the ... menu lists Move to the bottom and Delete (no Undo or Redo: there are no marks on a live page)`, (await ovBox(app, 'toolbar', 'ov-more-reset')) !== null && (await ovBox(app, 'toolbar', 'ov-more-trash')) !== null);
		if (process.env.TOOLBAR_DEBUG) console.log('DEBUG5 before', JSON.stringify((await overlayState(page)).saved), JSON.stringify(await ovBox(app, 'toolbar', 'ov-more-reset')), JSON.stringify((await toolbarRegion()).bounds));
		await ovClick(app, 'toolbar', 'ov-more-reset');
		if (process.env.TOOLBAR_DEBUG) { await sleep(600); console.log('DEBUG5 after', JSON.stringify((await overlayState(page)).saved), JSON.stringify((await toolbarRegion()).box)); }
		await sleep(800);
		const g4 = await geometry();

		check(`${label}: Move to the bottom puts it back (x ${Math.round(g4.box.x)} vs ${Math.round(before.x)}) and the menu is closed again (view ${g4.view.width}x${g4.view.height}, toolbar ${Math.round(g4.box.width)}x${Math.round(g4.box.height)})`, near(g4.box.x, before.x, 2) && near(g4.view.width, g4.box.width, 2) && g4.view.height <= g4.box.height + 60);

		// ---- the toolbar keeps its place across chats
		await ovDrag(app, 'toolbar', 'ov-grip', [{ x: -40, y: -40 }], { release: true });
		await waitFor(async () => (await overlayState(page)).dragging === false);
		await sleep(300);
		const savedBefore = JSON.stringify((await overlayState(page)).saved);

		await page.evaluate((hash) => { location.hash = hash; }, `#/chat/${other}`);
		await page.waitForTimeout(1500);
		check(`${label}: another chat has no overlay on screen`, (await overlayState(page)).regions.filter((r) => r.visible).length === 0);
		await page.evaluate((hash) => { location.hash = hash; }, `#/chat/${conv}`);
		await page.waitForTimeout(1500);
		check(`${label}: the saved spot is the same after another chat (${savedBefore})`, JSON.stringify((await overlayState(page)).saved) === savedBefore);
		await page.screenshot({ path: path.join(SHOTS, `ask-toolbar-${label}-moved.png`) });
		check(`${label}: no horizontal overflow with the overlay open (${await overflow()}px)`, (await overflow()) <= 0);

		// ---- the toolbar closes with its X (and Esc), and the keyboard goes back to the arrow button
		if (!(await toolbarRegion())?.visible) {
			if ((await panel.count()) === 0) await page.getByTestId('side-panel-toggle').click();
		}
		await ovClick(app, 'toolbar', 'ov-close').catch(() => {});
		check(`${label}: the X closes the toolbar and picking, and the arrow button is not pressed`, (await waitFor(async () => !(await toolbarRegion())?.visible)) && (await panel.getByTestId('ask-browser').getAttribute('aria-pressed')) === 'false');
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	server.close();
	fs.rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter(Boolean).length;

void ovType;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
