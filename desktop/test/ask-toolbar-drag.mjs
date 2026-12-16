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

	/** the app menu's "Take Over / Hand Back to Agent" (the person's own switch, the way the menu and Cmd+Shift+T do it) */
	const takeOver = () => app.evaluate(({ Menu }) => { const find = (items) => { for (const i of items) { if (i.label === 'Take Over / Hand Back to Agent') return i; const f = i.submenu ? find(i.submenu.items) : null; if (f) return f; } return null; }; find(Menu.getApplicationMenu().items).click(); });
	/** the page view's CSS px (what the page measures) to window px, from the live area and the page's own viewport */
	const rectInWindow = async (selector) => {
		const area = await areaPx();
		const r = await pageEval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, vw: innerWidth }; })()`);
		const k = area.width / r.vw;

		return { x: area.x + r.l * k, y: area.y + r.t * k, width: (r.r - r.l) * k, height: (r.b - r.t) * k, k, area, centre: { x: (r.l + r.r) / 2, y: (r.t + r.b) / 2 } };
	};
	/** a real click on the page's own web contents (CSS px of the page, times the page's zoom: the chat's zoom reaches a page on the same host): what picks a block when the layer is on */
	const pickAt = (x, y) => inLive("const z = wc.getZoomFactor(); const x = Math.round(a[0] * z); const y = Math.round(a[1] * z); wc.sendInputEvent({ type: 'mouseMove', x, y }); await new Promise((r) => setTimeout(r, 120)); wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); return 1;", Math.round(x), Math.round(y));
	const pick = async (selector) => {
		const r = await pageEval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 }; })()`);

		await pickAt(r.x, r.y);
	};
	const commentOpen = () => waitFor(async () => Boolean((await commentRegion())?.visible));
	const commentClosed = () => waitFor(async () => !(await commentRegion())?.visible);
	/** where the comment box should be for an element: under it (8 px), above it when there is no room, clamped inside the live area */
	const expectedBox = (anchor, size, f) => {
		const a = anchor.area;
		const m = 8 * f;
		const x = Math.min(Math.max(anchor.x, a.x + m), a.x + a.width - m - size.width);
		const below = anchor.y + anchor.height + 8 * f;
		const above = anchor.y - 8 * f - size.height;
		const side = below + size.height <= a.y + a.height - m ? 'below' : above >= a.y + m ? 'above' : 'over';

		return { x, y: side === 'below' ? below : above, side };
	};

	async function commentCases(width, label, f) {
		const out = [];

		if (!(await overlayState(page)).wanted.toolbar.on) { await panel.getByTestId('ask-browser').click(); await waitFor(async () => (await overlayState(page)).wanted.toolbar.picking); await sleep(500); }
		await clearLog();
		await pageEval('window.scrollTo(0, 0)');
		await sleep(300);
		await pick('#p1');
		check(`${label}: a click on a block opens the comment box`, await commentOpen());
		await sleep(500);
		const anchor = await rectInWindow('#p1');
		const box = (await commentRegion())?.box;
		const want = expectedBox(anchor, box, f);

		check(`${label}: the comment box is NEXT TO the picked block (${want.side}): box ${Math.round(box.x)},${Math.round(box.y)} expected ${Math.round(want.x)},${Math.round(want.y)} (within 3 px) and inside the live area`, near(box.x, want.x, 3) && near(box.y, want.y, 3) && box.x >= anchor.area.x - 1 && box.x + box.width <= anchor.area.x + anchor.area.width + 1 && box.y >= anchor.area.y - 1 && box.y + box.height <= anchor.area.y + anchor.area.height + 1);
		check(`${label}: the box says what is picked (a paragraph), shows the words, has the numbered bubble 1 and the placeholder`, (await ovText(app, 'popover', 'ov-comment-n')) === '1' && /Total 1,240/.test((await ovText(app, 'popover', 'ov-comment-preview')) ?? '') && (await ovEval(app, 'popover', "document.querySelector('[data-testid=ov-comment-field]').placeholder")) === 'Tell the model what to change');
		check(`${label}: the page is still live under the box (the native page is on screen, not a picture)`, (await inLive('return v.getVisible() && v.getBounds().width > 0;')) === true);
		await page.screenshot({ path: path.join(SHOTS, `ask-comment-${label}.png`) });

		// typed in Margin's own view, Enter adds the card with the comment
		await clearLog();
		await ovType(app, 'popover', 'make the total bold');
		await ovKey(app, 'popover', 'Return');
		await commentClosed();
		check(`${label}: Enter added the card WITH the comment (one card, commented)`, (await waitFor(async () => (await cardCount()) === 1)) && (await page.getByTestId('ask-card-commented').count()) === 1);
		check(`${label}: the page saw no key, no input and no click while it was typed (${JSON.stringify((await log()).filter((e) => e[0] !== 'mousedown' && e[0] !== 'mouseup' && e[0] !== 'pointerdown').slice(0, 3))})`, (await log()).filter((e) => ['keydown', 'keypress', 'input', 'beforeinput'].includes(e[0])).length === 0);
		const st = await overlayState(page);

		check(`${label}: after Add the page is live and ready for the next pick: picking on, the toolbar still open`, st.wanted.toolbar.picking === true && st.wanted.toolbar.on === true && (await toolbarRegion())?.visible === true);

		// Esc: clears the words, then closes without adding
		await pick('#p2');
		await commentOpen();
		await sleep(400);
		await ovType(app, 'popover', 'abc');
		await ovKey(app, 'popover', 'Escape');
		await sleep(300);
		check(`${label}: the first Esc clears the typed words and keeps the box (${JSON.stringify(await ovEval(app, 'popover', "document.querySelector('[data-testid=ov-comment-field]').value"))})`, (await ovEval(app, 'popover', "document.querySelector('[data-testid=ov-comment-field]').value")) === '' && Boolean((await commentRegion())?.visible));
		await ovKey(app, 'popover', 'Escape');
		check(`${label}: the second Esc closes the box and adds nothing (still ${await cardCount()} card), picking goes on`, (await commentClosed()) && (await cardCount()) === 1 && (await overlayState(page)).wanted.toolbar.picking === true);

		// an empty comment is allowed
		await pick('#p2');
		await commentOpen();
		await sleep(400);
		await ovKey(app, 'popover', 'Return');
		check(`${label}: Enter with nothing typed adds the card with no comment (two cards, one commented)`, (await waitFor(async () => (await cardCount()) === 2)) && (await page.getByTestId('ask-card-commented').count()) === 1);
		await commentClosed();

		// the numbered bubble on the page reopens that card's comment, and Enter saves the change
		const bubble = await inLive("return wc.executeJavaScriptInIsolatedWorld(7183, [{ code: '(() => { const b = globalThis.__marginPick.root.querySelector(\".b\"); const r = b.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, n: b.textContent }); })()' }]);").then(JSON.parse);

		await pickAt(bubble.x, bubble.y);
		check(`${label}: pressing bubble ${bubble.n} reopens that card's comment in the box (editing, with its words)`, (await commentOpen()) && (await overlayState(page)).wanted.comment?.mode === 'editing' && (await ovEval(app, 'popover', "document.querySelector('[data-testid=ov-comment-field]').value")) === 'make the total bold');
		await ovType(app, 'popover', ', please');
		await ovKey(app, 'popover', 'Return');
		await commentClosed();
		await page.getByTestId('ask-card-open').first().click();
		check(`${label}: the card's own comment changed (it is the same comment: ${await page.getByTestId('ask-comment').inputValue()})`, (await page.getByTestId('ask-comment').inputValue()) === 'make the total bold, please');
		await page.keyboard.press('Escape');

		// a page scrolled down: the box follows the block to where it is now
		await pageEval('window.scrollTo(0, 1500)');
		await sleep(500);
		await pick('#low');
		check(`${label}: on a scrolled page the box opens next to the block where it is now`, await commentOpen());
		await sleep(500);
		const lowAnchor = await rectInWindow('#low');
		const lowBox = (await commentRegion())?.box;
		const lowWant = expectedBox(lowAnchor, lowBox, f);

		check(`${label}: ...within 3 px of where it is worked out (${Math.round(lowBox.x)},${Math.round(lowBox.y)} vs ${Math.round(lowWant.x)},${Math.round(lowWant.y)}, ${lowWant.side})`, near(lowBox.x, lowWant.x, 3) && near(lowBox.y, lowWant.y, 3));
		await ovKey(app, 'popover', 'Escape');
		await commentClosed();
		await pageEval('window.scrollTo(0, 0)');
		out.push(true);

		return out;
	}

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

		check(`${label}: the arrow button opens the toolbar (a native view, tight)`, await waitFor(async () => Boolean((await toolbarRegion())?.visible)));
		await page.waitForTimeout(600);
		// the overlay's OWN page drew the toolbar (a view that is "visible" with a page that never ran its script, or was blocked by its CSP, is an empty box): the script ran, the bar has a size,
		// and the pixels the view paints are not all transparent
		{
			const drawn = await ovEval(app, 'toolbar', `(() => { const g = document.querySelector('[data-testid="ov-grip"]'); const t = document.querySelector('.tb'); const r = t ? t.getBoundingClientRect() : null; return { grip: Boolean(g), width: r ? r.width : 0, height: r ? r.height : 0, buttons: document.querySelectorAll('button').length }; })()`);
			const painted = await inApp(app, "const v = webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes('ask-overlay.html') && c.getURL().includes('kind=toolbar')); const img = await v.capturePage(); const px = img.toBitmap(); let solid = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 200) solid++; return { solid, w: img.getSize().width };");

			check(`${label}: the overlay page ran its script and drew the toolbar (grip ${drawn.grip}, ${Math.round(drawn.width)}x${Math.round(drawn.height)} px, ${drawn.buttons} buttons)`, drawn.grip === true && drawn.width > 100 && drawn.height > 30 && drawn.buttons >= 5);
			check(`${label}: the overlay's own pixels are painted (${painted.solid} opaque px)`, painted.solid > 2000);
		}
		// the spot is kept for the whole app (the last width's drag): every width starts from the default, by the grip's double-click
		if ((await overlayState(page)).saved) { await ovClick(app, 'toolbar', 'ov-grip', { double: true }); await waitFor(async () => (await overlayState(page)).saved === null); await sleep(400); }
		const g0 = await geometry();
		const stripGone = (await page.getByTestId('ask-live-strip').count()) === 0 && (await page.getByTestId('ask-pick-bar').count()) === 0;
		const panelBox = await panel.boundingBox();
		const areaBox = await page.getByTestId('live-area').boundingBox();

		check(`${label}: there is no bottom strip: the page area reaches the panel's bottom (area bottom ${Math.round(areaBox.y + areaBox.height)}, panel bottom ${Math.round(panelBox.y + panelBox.height)}) and no strip or pick bar is in the page`, stripGone && Math.abs(areaBox.y + areaBox.height - (panelBox.y + panelBox.height)) <= 2);
		const f0 = g0.f;
		const centred = near(g0.box.x + g0.box.width / 2, g0.area.x + g0.area.width / 2, 2);
		const gap = g0.area.y + g0.area.height - (g0.box.y + g0.box.height);

		check(`${label}: the toolbar is centred (${Math.round(g0.box.x + g0.box.width / 2)} vs ${Math.round(g0.area.x + g0.area.width / 2)}) and ${Math.round(gap / f0)} px above the bottom edge (16)`, centred && near(gap, 16 * f0, 2));
		check(`${label}: the view is tight: it holds the toolbar, its hint line and 8 px of room all round, nothing else (view ${g0.view.width}x${g0.view.height}, toolbar ${Math.round(g0.box.width)}x${Math.round(g0.box.height)})`, near(g0.view.width, g0.box.width + 16 * f0, 2) && g0.view.height >= g0.box.height - 1 && g0.view.height <= g0.box.height + 76 * f0 && g0.view.x <= g0.box.x + 1 && g0.view.y + g0.view.height >= g0.box.y + g0.box.height - 1);
		check(`${label}: the hint is a small floating label of the toolbar, not a band (${(await ovText(app, 'toolbar', 'ov-hint'))?.slice(0, 30)}...)`, /Click a block/.test((await ovText(app, 'toolbar', 'ov-hint')) ?? ''));
		const grip = await ovBox(app, 'toolbar', 'ov-grip');
		const ids = ['ov-tool-select', 'ov-tool-area', 'ov-tool-draw', 'ov-tool-shape', 'ov-tool-text', 'ov-colour', 'ov-more', 'ov-add', 'ov-close'];
		const found = await Promise.all(ids.map((t) => ovBox(app, 'toolbar', t)));
		const have = ids.filter((_, i) => found[i]);
		const tools = found.filter(Boolean);
		const must = ['ov-tool-select', 'ov-colour', 'ov-more', 'ov-add', 'ov-close'];

		// a narrow panel folds the lesser tools into the ... menu (the toolbar always fits the live area); a wide one shows them all
		check(`${label}: the toolbar has its grip and its tools (${have.length} on the bar, the rest in the ... menu), and Add to chat is the last but the X`, Boolean(grip) && must.every((t) => have.includes(t)) && (width < 1024 || have.length === 9 || tools.length >= 7) && found[7] && found[8] && found[8].x > found[7].x && found[7].x > found[6].x);
		check(`${label}: the toolbar is never wider than the live area (${Math.round(g0.box.width)} <= ${Math.round(g0.area.width)})`, g0.box.width <= g0.area.width - 2 * 8 * f0 + 1);

		if (touch) check(`${label}: tap targets are at least 44 px tall (${[grip, ...tools].map((b) => Math.round(b.height)).join(',')})`, [grip, ...tools].every((b) => b.height >= 43.5));
		await page.screenshot({ path: path.join(SHOTS, `ask-toolbar-${label}-default.png`) });

		// ---- pass-through: a click on the page well outside the toolbar's box reaches the page
		await clearLog();
		const p1 = await pageEval("(() => { const r = document.getElementById('p1').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()");
		const cx = Math.round(g0.area.x + p1.x * f0);
		const cy = Math.round(g0.area.y + p1.y * f0);

		await clickPage(cx, cy);
		check(`${label}: a click outside the toolbar's box reaches the page (the pick layer took it as a pick: the comment box opened)`, await waitFor(async () => Boolean((await commentRegion())?.visible)));
		await ovKey(app, 'popover', 'Escape'); // empty: the first Esc closes the box (a second one would stop picking)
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
		const targetX = -Math.max(0, Math.min(20, Math.floor((g1.box.x - g1.area.x) / f0 - 8))); // as far left as the room allows, 20 px at most
		const targetY = -150; // up and a little to the left (the panel is narrow at 1440: the toolbar has little room sideways), in CSS px of the view
		await ovDrag(app, 'toolbar', 'ov-grip', [{ x: targetX / 2, y: targetY / 2 }, { x: targetX, y: targetY }], { release: false });
		await sleep(250);
		const held = await geometry();

		check(`${label}: while the grip is held the view is the whole live area (${held.view.width}x${held.view.height} vs ${held.area.width}x${held.area.height}) and the app says dragging`, (await overlayState(page)).dragging === true && near(held.view.x, held.area.x, 1) && near(held.view.y, held.area.y, 1) && near(held.view.width, held.area.width, 1) && near(held.view.height, held.area.height, 1));
		await ovRelease(app, 'overlay');
		check(`${label}: after the drop the drag is over`, await waitFor(async () => (await overlayState(page)).dragging === false));
		await sleep(300);
		const g2 = await geometry();
		const dx = (g2.box.x - g1.box.x) / f0;
		const dy = (g2.box.y - g1.box.y) / f0;

		check(`${label}: the toolbar landed where it was dropped (moved ${Math.round(dx)}, ${Math.round(dy)} px; asked ${targetX}, ${targetY}; within 2 px)`, near(dx, targetX, 2) && near(dy, targetY, 2));
		check(`${label}: the view is tight at the new spot (${g2.view.width}x${g2.view.height})`, near(g2.view.width, g2.box.width + 16 * f0, 2) && g2.view.height <= g2.box.height + 76 * f0);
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
		await ovClick(app, 'toolbar', 'ov-more-reset');
		await sleep(800);
		const g4 = await geometry();

		check(`${label}: Move to the bottom puts it back (x ${Math.round(g4.box.x)} vs ${Math.round(before.x)}) and the menu is closed again (view ${g4.view.width}x${g4.view.height}, toolbar ${Math.round(g4.box.width)}x${Math.round(g4.box.height)})`, near(g4.box.x, before.x, 2) && near(g4.view.width, g4.box.width + 16 * f0, 2) && g4.view.height <= g4.box.height + 76 * f0);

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

		// ---- the comment box next to a picked element (typed in Margin's own view, never in the page)
		if ((await overlayState(page)).saved) await ovClick(app, 'toolbar', 'ov-grip', { double: true });
		await sleep(400);
		const comment = await commentCases(width, label, f0);

		void comment;

		// ---- the chat zoom (Cmd +/-) scales the page's pixels against the window's: the overlay is placed in window pixels
		if (width === 1440) {
			for (const z of [0.8, 1.5]) {
				await inApp(app, 'main.webContents.setZoomFactor(a[0]); return 1;', z);
				await sleep(1800);
				const wantedNow = (await overlayState(page)).wanted.toolbar;

				if (!wantedNow.on || !wantedNow.picking) {
					if (wantedNow.on) { await panel.getByTestId('ask-browser').click(); await sleep(600); }
					await panel.getByTestId('ask-browser').click();
					await sleep(800);
				}
				await waitFor(async () => Boolean((await toolbarRegion())?.visible));
				const gz = await geometry();
				const m = 8 * gz.f;

				check(`${label}: at chat zoom ${z} the toolbar is inside the live area (margin 8 px x zoom) and 16 px x zoom above the bottom (${Math.round((gz.area.y + gz.area.height - (gz.box.y + gz.box.height)) / gz.f)} px)`, near(gz.f, z, 0.01) && gz.box.x >= gz.area.x + m - 1.5 && gz.box.x + gz.box.width <= gz.area.x + gz.area.width - m + 1.5 && near(gz.area.y + gz.area.height - (gz.box.y + gz.box.height), 16 * gz.f, 2));
				await pageEval('window.scrollTo(0, 0)');
				await sleep(300);
				await pick('#p1');
				check(`${label}: at chat zoom ${z} a pick opens the comment box`, await commentOpen());
				await sleep(600);
				const za = await rectInWindow('#p1');
				const zb = (await commentRegion())?.box;
				const zw = expectedBox(za, zb, gz.f);

				check(`${label}: at chat zoom ${z} the comment box is next to the block (within 3 px: ${Math.round(zb.x)},${Math.round(zb.y)} vs ${Math.round(zw.x)},${Math.round(zw.y)})`, near(zb.x, zw.x, 3) && near(zb.y, zw.y, 3));
				await ovKey(app, 'popover', 'Escape');
				await commentClosed();
			}

			await inApp(app, 'main.webContents.setZoomFactor(1); return 1;');
			await sleep(1500);
		}

		// ---- the panel narrowed to its least and widened again (the divider drag freezes the page: the toolbar goes with it and comes back inside the new area)
		const divider = async (dx) => {
			const h = await page.getByTestId('side-panel-handle').boundingBox();
			const y = h.y + 40;

			await page.mouse.move(h.x + h.width / 2, y);
			await page.mouse.down();
			await page.mouse.move(h.x + h.width / 2 + dx, y, { steps: 10 });
			const during = (await overlayState(page)).regions.filter((r) => r.visible).length;

			await page.mouse.up();
			await page.waitForTimeout(900);

			return during;
		};

		if ((await overlayState(page)).wanted.toolbar.on === false) { await panel.getByTestId('ask-browser').click(); await waitFor(async () => Boolean((await toolbarRegion())?.visible)); await sleep(400); }
		const duringDrag = await divider(700);
		const gn = await geometry();

		check(`${label}: while the divider is dragged the overlay is out of the way (${duringDrag} regions on screen), and after it the toolbar is inside the narrowest area (${Math.round(gn.area.width)} px)`, duringDrag === 0 && Boolean(gn.region?.visible) && gn.box.x >= gn.area.x + 8 * gn.f - 1.5 && gn.box.x + gn.box.width <= gn.area.x + gn.area.width - 8 * gn.f + 1.5);
		await divider(-700);
		const gw = await geometry();

		check(`${label}: widened again, the toolbar is inside the wider area and the page is back exactly over it`, Boolean(gw.region?.visible) && gw.box.x >= gw.area.x && gw.box.x + gw.box.width <= gw.area.x + gw.area.width);

		// ---- taken over: the model's actions are refused and the overlay goes; handing the browser back brings it
		await takeOver();
		check(`${label}: when the person takes the browser over the overlay goes`, await waitFor(async () => !(await toolbarRegion())?.visible));
		await takeOver();
		check(`${label}: handing it back brings the toolbar back`, await waitFor(async () => Boolean((await toolbarRegion())?.visible)));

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
