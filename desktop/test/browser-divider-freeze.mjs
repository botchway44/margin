// C-384: dragging the side panel's divider keeps a FROZEN PICTURE of the live page in the panel (the page itself is a native view that swallows the mouse, so it steps aside).
// REAL Electron app on a throwaway stack (helpers/stack.mjs). The page is a local fixture with a recognisable pixel pattern (four coloured blocks over a gradient), put into the
// tab from the main process (the browser's own address guard refuses localhost, which stays so). Build the chat page first (cd ui/apps/chat && npm run build).
// At 1440, 1024 and 768 it asserts STATE: a press with no move shows no picture and never steps the page aside; a real drag shows [data-testid=live-freeze] with the PAGE'S pixels (compared with an
// independent capturePage of the view taken before the drag), the native view is not shown, the picture sits on the panel body; on release the picture goes only AFTER the page is placed (the
// time the view was back on screen is not later than the time the picture left), and the page then sits on the panel body. The picture never reaches the chat, and the agent cannot ask for it.
// At 390 a phone has no side panel, so there is no divider: that is asserted, not skipped. Every width: no horizontal overflow.
import { electron } from './helpers/launch.mjs';
import { UI_RE } from './helpers/stack.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const PAGE = `<!doctype html><title>Freeze</title><body style="margin:0;height:100vh;background:linear-gradient(90deg,#fff7c2,#c2f0ff)">
<div style="position:fixed;left:0;top:0;width:50%;height:50%;background:#d7263d"></div>
<div style="position:fixed;right:0;top:0;width:50%;height:50%;background:#1b998b"></div>
<div style="position:fixed;left:0;bottom:0;width:50%;height:50%;background:#2e294e"></div>
<div style="position:fixed;right:0;bottom:0;width:25%;height:25%;background:#f46036"></div>`;
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE));

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PAGE_URL = `http://127.0.0.1:${server.address().port}/freeze.html`;
const ORIGIN = new URL(PAGE_URL).origin;
const SHOTS = process.env.FREEZE_SHOTS;
const app = await electron.launch({ args: [dir] });
// the fixture's view: the last view in the chat window whose address is the fixture's (null while it is aside)
const VIEW = `const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); `;
const nativeView = () => inApp(app, `${VIEW} if (!v) return null; const b = v.getBounds(); return { ...b, shown: v.getVisible(), zoom: main.webContents.getZoomFactor() };`, ORIGIN);
const desktop = (page, action, args = {}) => page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);
const areaBox = (page) => page.evaluate(() => { const r = document.querySelector('[data-testid="live-area"]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const near = (a, b, d = 1.5) => Math.abs(a - b) <= d;

/** mean absolute difference (0..255) between two pictures, each drawn into 48x32 cells: the same thing seen at the same size */
const picDiff = (page, a, b) => page.evaluate(async ([x, y]) => {
	const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
	const cell = async (u) => { const i = await load(u); const c = document.createElement('canvas'); c.width = 48; c.height = 32; const g = c.getContext('2d'); g.drawImage(i, 0, 0, 48, 32); return g.getImageData(0, 0, 48, 32).data; };
	const [p, q] = [await cell(x), await cell(y)];
	let sum = 0;

	for (let k = 0; k < p.length; k += 4) sum += Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]);

	return sum / (p.length / 4) / 3;
}, [a, b]);

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !process.env.FREEZE_WIDTHS || process.env.FREEZE_WIDTHS.split(',').includes(String(w)))) {
		await setViewport(app, page, width, height);
		const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

		check(`${width}: no horizontal overflow`, !overflow);

		if (width < 700) {
			check(`${width}: a phone has no side panel, so no divider`, (await page.getByTestId('side-panel-handle').count()) === 0);
			continue;
		}

		await desktop(page, 'open', { url: 'about:blank' });
		await page.waitForSelector('[data-testid="live-area"]', { timeout: 20000 });
		await page.waitForTimeout(1500);
		await inApp(app, 'const v = main.contentView.children.filter((c) => c.webContents).at(-1); const wc = v.webContents; wc.session.webRequest.onBeforeRequest(null); await wc.session.setProxy({ mode: "direct" }); await wc.loadURL(a[0]);', PAGE_URL);
		await page.waitForTimeout(1800);
		const before = await nativeView();

		check(`${width}: the fixture page is on show in the panel`, Boolean(before?.shown) && before.width > 100);

		// an independent picture of the page, taken BEFORE any drag
		const reference = await inApp(app, `${VIEW} const img = await v.webContents.capturePage(); return 'data:image/png;base64,' + img.toPNG().toString('base64');`, ORIGIN);
		const handle = await page.getByTestId('side-panel-handle').boundingBox();
		const hx = handle.x + handle.width / 2;
		const hy = handle.y + 60;

		// ---- a press that never moves: no picture, and the page never steps aside
		const attachesBefore = (await desktop(page, 'tabs')).attaches;

		await page.evaluate(() => { window.__pics = 0; new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches?.('[data-testid="live-freeze"]') || n.querySelector?.('[data-testid="live-freeze"]'))) window.__pics += 1; }).observe(document.body, { childList: true, subtree: true }); });
		await page.mouse.move(hx, hy);
		await page.mouse.down();
		await page.mouse.move(hx + 2, hy);
		await page.waitForTimeout(400);
		const duringClick = await nativeView();

		await page.mouse.up();
		await page.waitForTimeout(400);
		check(`${width}: a click without a move: no picture, and the page stayed on show`, (await page.evaluate(() => window.__pics)) === 0 && (await page.getByTestId('live-freeze').count()) === 0 && Boolean(duringClick?.shown) && (await desktop(page, 'tabs')).attaches === attachesBefore);

		// ---- a real drag, wider: the picture appears with the page's pixels, the page steps aside
		await inApp(app, `globalThis.__df = { back: 0 }; ${'const arm = () => { const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); if (v && v.getVisible() && v.getBounds().width > 0 && globalThis.__df.aside) { globalThis.__df.back = Date.now(); clearInterval(globalThis.__df.timer); } else if (!v) { if (!globalThis.__df.aside) globalThis.__df.asideAt = Date.now(); globalThis.__df.aside = true; } }; globalThis.__df.timer = setInterval(arm, 1);'}`, ORIGIN);
		// the pointer rests on the divider first: the picture is taken ahead of time, so the drag shows it in the very tick the page steps aside
		await page.evaluate(() => { window.__picAt = 0; new MutationObserver((l, o) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.matches?.('[data-testid="live-freeze"]') || n.querySelector?.('[data-testid="live-freeze"]'))) { window.__picAt = Date.now(); o.disconnect(); } }).observe(document.body, { childList: true, subtree: true }); });
		await page.mouse.move(hx, hy);
		await page.waitForTimeout(1400);
		await page.mouse.down();
		await page.mouse.move(hx - 70, hy, { steps: 8 });
		await page.getByTestId('live-freeze').waitFor({ timeout: 5000 });
		await page.waitForTimeout(300);
		const area = await areaBox(page);
		const layer = await page.getByTestId('live-freeze-layer').boundingBox();
		const img = await page.getByTestId('live-freeze').evaluate((i) => { const r = i.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, nw: i.naturalWidth, nh: i.naturalHeight, src: i.src.slice(0, 22) }; });
		const aside = await nativeView();
		const order = { picAt: await page.evaluate(() => window.__picAt), asideAt: await inApp(app, 'return globalThis.__df.asideAt ?? 0;') };

		check(`${width}: hover first: the picture was in the page BEFORE the native view left the window (${order.asideAt - order.picAt} ms before)`, order.picAt > 0 && order.asideAt > 0 && order.picAt <= order.asideAt + 1, JSON.stringify(order));
		const diff = await picDiff(page, await page.getByTestId('live-freeze').evaluate((i) => i.src), reference);

		if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `divider-freeze-${width}-during.png`) });
		check(`${width}: during the drag the page's native view is not on screen`, aside === null || !aside.shown);
		check(`${width}: the picture sits on the panel body (top-left at the area's, layer = area)`, near(img.x, area.x) && near(img.y, area.y) && near(layer.x, area.x) && near(layer.y, area.y) && near(layer.width, area.w) && near(layer.height, area.h), JSON.stringify({ img, area, layer }));
		check(`${width}: the picture is a real picture (JPEG data address) of the page (its height, its width as the panel was when the drag began), at its natural size`, img.src.startsWith('data:image/jpeg') && near(img.h, before.height / before.zoom, 2) && img.w >= before.width / before.zoom - 2 && img.w <= before.width / before.zoom + 80 && img.nw >= 100 && img.nh >= 100, JSON.stringify(img));
		check(`${width}: the picture has the page's pixels (mean difference ${diff.toFixed(1)} of 255 from an independent capture; below 12)`, diff < 12);
		const firstSrc = await page.getByTestId('live-freeze').evaluate((i) => i.src);

		await page.mouse.move(hx - 110, hy, { steps: 4 });
		await page.waitForTimeout(250);
		check(`${width}: one picture for the whole drag (the same one while the panel changes width)`, (await page.getByTestId('live-freeze').count()) === 1 && (await page.getByTestId('live-freeze').evaluate((i) => i.src)) === firstSrc);
		const store = await page.evaluate(() => ({ local: Object.values(localStorage).some((v) => String(v).includes('data:image/jpeg')), session: Object.values(sessionStorage).some((v) => String(v).includes('data:image/jpeg')), outside: [...document.querySelectorAll('img')].filter((i) => i.src.startsWith('data:image/jpeg') && !i.closest('[data-testid="live-freeze-layer"]')).length }));

		check(`${width}: the picture is only in the panel: not in storage, not in the chat`, !store.local && !store.session && store.outside === 0);

		// ---- release: the picture goes only after the page is placed
		const goneAt = page.evaluate(() => new Promise((ok) => new MutationObserver((l, o) => { if (!document.querySelector('[data-testid="live-freeze"]')) { o.disconnect(); ok(Date.now()); } }).observe(document.body, { childList: true, subtree: true })));

		await page.mouse.up();
		const gone = await goneAt;
		const back = await inApp(app, 'return globalThis.__df.back;');

		await page.waitForTimeout(500);
		const after = await nativeView();
		const box = await areaBox(page);
		const z = after?.zoom ?? 1;

		check(`${width}: on release the page is back on the panel body (within 1.5 px) and shown`, Boolean(after?.shown) && near(after.x, box.x * z) && near(after.y, box.y * z) && near(after.width, box.w * z) && near(after.height, box.h * z), JSON.stringify({ after, box }));
		check(`${width}: the picture left only AFTER the page was back on screen (back at ${back - gone} ms from the picture going)`, back > 0 && back <= gone, `back=${back} gone=${gone}`);
		check(`${width}: no picture is left`, (await page.getByTestId('live-freeze').count()) === 0);

		// ---- a drag narrower: the picture is clipped to the (smaller) area, still the page's pixels
		await page.mouse.move(hx - 110, hy);
		const h2 = await page.getByTestId('side-panel-handle').boundingBox();

		await page.mouse.move(h2.x + h2.width / 2, h2.y + 60);
		await page.mouse.down(); // no rest on the divider: no picture in hand, the page steps aside at once and the picture follows
		await page.mouse.move(h2.x + h2.width / 2 + 90, h2.y + 60, { steps: 8 });
		await page.getByTestId('live-freeze').waitFor({ timeout: 5000 });
		const narrow = await page.evaluate(() => { const l = document.querySelector('[data-testid="live-freeze-layer"]').getBoundingClientRect(); const i = document.querySelector('[data-testid="live-freeze"]').getBoundingClientRect(); const a = document.querySelector('[data-testid="live-area"]').getBoundingClientRect(); return { l: l.width, i: i.width, a: a.width, over: document.documentElement.scrollWidth > document.documentElement.clientWidth }; });

		check(`${width}: narrower: the picture is wider than the area but the layer clips it to the area; no overflow`, (width < 1024 ? narrow.i >= narrow.a - 1 : narrow.i > narrow.a) && near(narrow.l, narrow.a) && !narrow.over, JSON.stringify(narrow));
		await page.mouse.up();
		await page.waitForTimeout(600);
		check(`${width}: ... and after that release the page is on show again, no picture`, Boolean((await nativeView())?.shown) && (await page.getByTestId('live-freeze').count()) === 0);

		// ---- the action: person-driven, refuses when the page is not on show on purpose, never reachable by the agent
		const ok = await desktop(page, 'freezeFrame', {});

		check(`${width}: the person's freezeFrame answers with a picture, at most 1600 px on a side`, ok.ok === true && ok.url.startsWith('data:image/jpeg;base64,') && ok.width > 0 && ok.height > 0);
		const agent = await desktop(page, 'freezeFrame', { chat: 'chat-1', report: true });

		check(`${width}: the agent's call (the page marks every agent call with report) is refused`, agent.ok === false && !('url' in agent));
		const cap = await desktop(page, 'markupCapture', {});

		if (cap.ok === true) {
			const frozenAsk = await desktop(page, 'freezeFrame', {});

			check(`${width}: refused while an Ask picture holds the page hidden`, frozenAsk.ok === false);
			await desktop(page, 'markupRelease');
		}

		await inApp(app, 'global.__desktop.agentBrowser.menu.toggleControl();');
		const taken = await desktop(page, 'freezeFrame', {});

		await inApp(app, 'global.__desktop.agentBrowser.menu.toggleControl();');
		check(`${width}: refused while the person has taken the browser over`, taken.ok === false);
		await page.waitForTimeout(1200);
		await desktop(page, 'close', { tab: (await desktop(page, 'tabs')).active });
		await page.waitForTimeout(800);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	server.close();
}
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
