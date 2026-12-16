// The live browser's compact top bar (docs/plans/browser-top-bar.md, slice 1), in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store,
// data folder, ports; never :8123 / :8124 / ~/.margin). The page is a LOCAL fixture on a throwaway 127.0.0.1 server, put into the tab from the main process (the browser's own address
// guard refuses localhost, which stays so). Build the chat page first (cd ui/apps/chat && npm run build).
// At 1440 and 1024 (one controls row, 36 px, 37 px in all) and 768 (one 44 px row, 53 px); the pages are tabs of the PANEL's strip (desktop/test/panel-tabs.mjs); at 390 a phone has no side panel, so
// there is no Browser tab and no arrow button: that is asserted, not skipped. It asserts STATE and geometry, never page text:
//   - the chrome has ONE fixed height (it does not move when a second and third tab open), no tabs row of its own, no Ask row and no "Signed-in sites" text;
//   - no two controls overlap, no horizontal overflow, 44 px targets on touch widths, the strip's + is pinned at the end of the tabs;
//   - the native page's bounds match the live area (x, y, right, bottom) within 1.5 px: at rest, with three tabs, with More closed again, with the toolbar open, and in the narrowest panel;
//   - the arrow button opens the ask toolbar as a strip under the page (the page area shortens by exactly its height), Add to chat with nothing picked adds one card, the X closes it;
//   - in a narrow panel Forward (and Reload in the 44 px row) move into More; the sign-ins are a row of More at every width, and the address box keeps its room.
// Run: node desktop/test/browser-top-bar.mjs   (TOPBAR_ONLY=1440 limits the widths; TOPBAR_SHOTS=dir keeps screenshots)
import { electron } from './helpers/launch.mjs';
import { ovAttr, ovBox, ovClick, ovEval, ovKey, ovText, ovTool, overlayState } from './helpers/overlay.mjs';
import { openTabs } from './helpers/panel.mjs';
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
const SHOTS = process.env.TOPBAR_SHOTS || os.tmpdir();
const heights = [];

const server = http.createServer((req, res) => {
	if (!req.url.startsWith('/markup-page')) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'markup-page.html')));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const PAGE_URL = `${base}/markup-page.html`;

async function seed(label) {
	const conv = id();
	const chain = [];
	const link = (m) => { const prev = chain[chain.length - 1]; if (prev) { m.parent = prev.id; prev.children.push(m.id); } chain.push(m); return m; };
	const mk = (role, content, extra = {}) => link({ id: id(), convId: conv, role, type: 'text', content, extra: [], parent: null, children: [], timestamp: Date.now() - 5000 + chain.length * 1000, ...extra });

	link({ id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 });
	mk('user', 'I am looking at the quarterly report page.');
	mk('assistant', 'Thanks, tell me what to look at.', { model: 'scripted' });
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-top-bar-${label}`, lastModified: Date.now(), currNode: chain[chain.length - 1].id }] });
	await post('/api/messages/put', { docs: chain });

	return conv;
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
const inView = (match, src, ...args) => inApp(app, `const v = main.contentView.children.find((c) => c.webContents && ${match}); if (!v) return { missing: true }; const wc = v.webContents; ${src}`, ...args);
const onFixture = 'c.webContents.getURL().startsWith(a[0])';
const NATIVE = `const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); return v ? { ...v.getBounds(), shown: v.getVisible(), zoom: main.webContents.getZoomFactor(), content: main.getContentSize() } : null;`;

try {
	const page = await app.firstWindow();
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
	const chromeBox = () => page.getByTestId('live-chrome').boundingBox();
	const areaBox = () => page.getByTestId('live-area').boundingBox();
	const tabsNow = () => page.evaluate(() => window.desktop.browser.run('tabs'));

	/** the native page against the live area (window pixels x zoom), within 1.5 px */
	async function agrees(label) {
		await page.waitForTimeout(1300);
		const box = await page.evaluate(() => { const r = document.querySelector('[data-testid="live-area"]')?.getBoundingClientRect(); return r ? { x: r.left, y: Math.max(0, r.top), right: r.right, bottom: Math.min(r.bottom, innerHeight) } : null; });
		const n = await inApp(app, NATIVE, base);

		if (!box || !n) return check(label, false, `box=${JSON.stringify(box)} native=${JSON.stringify(n)}`);
		const z = n.zoom;
		const want = { x: box.x * z, y: box.y * z, right: Math.min(box.right * z, n.content[0]), bottom: Math.min(box.bottom * z, n.content[1]) };
		const got = { x: n.x, y: n.y, right: n.x + n.width, bottom: n.y + n.height };

		check(label, n.shown && Object.keys(want).every((k) => Math.abs(want[k] - got[k]) <= 1.5), `want ${JSON.stringify(want)} got ${JSON.stringify(got)} shown ${n.shown}`);
	}

	/** an element's box lies OUTSIDE the native page's rectangle (the page is a native view above everything in the chat page: a menu under it cannot be seen or pressed, and Playwright cannot tell) */
	async function outsideNative(testid) {
		const n = await inApp(app, NATIVE, base);
		const b = await page.getByTestId(testid).boundingBox();
		const z = n.zoom;
		const ix = Math.min((b.x + b.width) * z, n.x + n.width) - Math.max(b.x * z, n.x);
		const iy = Math.min((b.y + b.height) * z, n.y + n.height) - Math.max(b.y * z, n.y);

		return !(ix > 1 && iy > 1);
	}

	const toolbar = async () => (await overlayState(page)).regions.find((r) => r.id === 'toolbar');
	/** the native page is not on show (hidden or gone) */
	const nativeGone = async () => { const n = await inApp(app, NATIVE, base); return !n || !n.shown || n.width === 0 || n.height === 0; };
	const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await page.waitForTimeout(150); } return false; };

	/** every control of the bar: its box, and whether two of them cross */
	const controls = () => page.getByTestId('live-nav-row').evaluate((row) => {
		const list = [...row.querySelectorAll('button, a, input')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({ id: el.getAttribute('data-testid') || el.getAttribute('aria-label') || el.tagName, r: el.getBoundingClientRect() }));
		const crossing = [];

		for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
			const a = list[i].r;
			const b = list[j].r;

			if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) crossing.push(`${list[i].id}/${list[j].id}`);
		}

		const rowBox = row.getBoundingClientRect();

		return { crossing, outside: list.filter((c) => c.r.left < rowBox.left - 0.5 || c.r.right > rowBox.right + 0.5).map((c) => c.id), small: list.filter((c) => c.id !== 'live-address' && (c.r.height < 43.5 || c.r.width < 43.5) && c.id !== 'live-bookmark').map((c) => `${c.id} ${Math.round(c.r.width)}x${Math.round(c.r.height)}`), star: list.find((c) => c.id === 'live-bookmark')?.r.height ?? 0 };
	});

	/** drag the divider by dx (positive = narrower), the way a person does */
	async function drag(dx) {
		const h = await page.getByTestId('side-panel-handle').boundingBox();
		const y = h.y + 40;

		await page.mouse.move(h.x + h.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(h.x + h.width / 2 + dx, y, { steps: 12 });
		await page.mouse.up();
		await page.waitForTimeout(700);
	}

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !process.env.TOPBAR_ONLY || process.env.TOPBAR_ONLY.split(',').includes(String(w)))) {
		const wide = width >= 1024;
		const touch = width <= 768;
		const conv = await seed(String(width));

		await setViewport(app, page, width, height, 600);
		await page.evaluate((hash) => { location.hash = hash; location.reload(); }, `#/chat/${conv}`);
		await page.getByText('Thanks, tell me what to look at.').first().waitFor({ timeout: 60000 });
		await page.waitForTimeout(1200);

		if (width <= 430) {
			check(`${width}: a phone offers no side panel, so no Browser tab and no arrow button`, (await page.getByTestId('side-panel').count()) === 0 && (await page.getByTestId('ask-browser').count()) === 0);
			check(`${width}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
			continue;
		}

		// ---- the Browser tab with the local page in it
		if (!(await panel.count())) await page.getByTestId('side-panel-toggle').click();
		await panel.getByTestId('panel-new').click();
		await panel.getByTestId('panel-new-browser').click();
		await panel.getByTestId('live-browser').waitFor({ timeout: 10000 });
		await page.waitForTimeout(2500);
		await inView('c.webContents.getURL() === "about:blank"', 'wc.session.webRequest.onBeforeRequest(null); await wc.session.setProxy({ mode: "direct" }); await wc.loadURL(a[0]);', PAGE_URL);
		await page.waitForTimeout(2200);

		// ---- the bar: one fixed height, one row, no Ask row and no "Signed-in sites" text
		const want = wide ? 37 : 53;
		const one = await chromeBox();

		heights.push(`${width}: ${one.height}`);
		check(`${width}: the bar is ${want} px tall with one tab (${one.height})`, Math.abs(one.height - want) < 0.6);
		check(`${width}: one row (${wide ? '36 px' : '44 px buttons'}), and no tabs row of its own: the page is a tab of the panel strip`, (await page.evaluate((w) => { const n = document.querySelector('[data-testid="live-nav-row"]')?.getBoundingClientRect(); return Boolean(n) && Math.round(n.height) === (w ? 36 : 52) && !document.querySelector('[data-testid="live-tabs-row"], [data-testid="live-tabs-button"], [data-testid="live-tabs"]'); }, wide)) && (await openTabs(page)).filter((t) => t === 'browser').length === 1);
		const text = await panel.getByTestId('live-chrome').innerText();

		check(`${width}: no Ask row, no "Signed-in sites" text`, (await page.getByTestId('live-actions').count()) === 0 && !/Signed-in sites/.test(text) && !/(^|\s)Ask(\s|$)/.test(text));
		await agrees(`${width}: the page sits exactly over the live area`);

		// ---- a second and third tab: the bar does not move, and the + stays pinned at the end
		await page.evaluate(() => window.desktop.browser.run('open', { url: 'about:blank' }));
		await page.evaluate(() => window.desktop.browser.run('open', { url: 'about:blank' }));
		await page.waitForTimeout(2600);
		const three = await chromeBox();

		check(`${width}: three tabs leave the bar at ${want} px (no jump, was ${one.height}, now ${three.height})`, Math.abs(three.height - one.height) < 0.6);

		if (wide) {
			const plus = await page.evaluate(() => { const p = document.querySelector('[data-testid="panel-new"]').getBoundingClientRect(); const s = document.querySelector('[data-testid="side-tabs"]').getBoundingClientRect(); return { pinned: p.left >= s.right - 1 && p.right <= document.documentElement.clientWidth, tabs: document.querySelectorAll('[data-testid="side-tabs"] [role="tab"]').length }; });

			check(`${width}: the strip's + is pinned at the end of the tabs (${plus.tabs} tabs)`, plus.pinned && plus.tabs === 3);
		} else {
			check(`${width}: the strip's tab-count button says 3`, /\s3$/.test((await page.getByTestId('side-tabs-button').innerText()).trim()));
		}

		// back to the page's own tab (the arrow is off on a blank one)
		const all = (await tabsNow()).tabs;
		const mine = all.find((t) => t.url.startsWith(base));

		await page.evaluate((t) => window.desktop.browser.run('show-tab', { tab: t }), mine.tab);
		await page.waitForTimeout(1800);
		await agrees(`${width}: three tabs open: the page still sits exactly over the live area`);

		// ---- geometry: nothing overlaps, nothing is outside the row, 44 px targets on touch widths, no overflow
		const c = await controls();

		check(`${width}: no two controls overlap${c.crossing.length ? ` (${c.crossing.join(', ')})` : ''}`, c.crossing.length === 0);
		check(`${width}: every control is inside the row${c.outside.length ? ` (${c.outside.join(', ')})` : ''}`, c.outside.length === 0);
		if (touch) check(`${width}: tap targets are at least 44 px${c.small.length ? ` (${c.small.join(', ')})` : ''} and the star is 44 px (${Math.round(c.star)})`, c.small.length === 0 && c.star >= 43.5);
		check(`${width}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);

		// ---- More: a dark menu that FLOATS over the page (nothing moves); the live page is a still picture while it is open, and comes back at the same rectangle
		const before = await areaBox();

		await panel.getByTestId('live-more').click();
		await panel.getByTestId('live-more-menu').waitFor({ timeout: 5000 });
		await page.waitForTimeout(1300);
		const grown = await chromeBox();
		const menuBox = await panel.getByTestId('live-more-menu').boundingBox();
		const panelBox = await panel.boundingBox();

		check(`${width}: More floats: the bar (${Math.round(grown.height)} px) and the page area (${Math.round((await areaBox()).height)} px) did not move, the menu is inside the panel and over the page`, Math.abs(grown.height - three.height) < 0.6 && Math.abs((await areaBox()).height - before.height) < 0.6 && Math.abs((await areaBox()).y - before.y) < 0.6 && menuBox.x >= panelBox.x - 0.5 && menuBox.x + menuBox.width <= panelBox.x + panelBox.width + 0.5 && menuBox.y + menuBox.height > before.y + 20 && (await panel.getByTestId('live-more-menu').evaluate((el) => getComputedStyle(el).position)) === 'absolute');
		check(`${width}: with More open the native page is hidden and a still of it is shown`, (await until(nativeGone)) && (await panel.getByTestId('live-menu-still').count()) === 1);
		check(`${width}: More holds Bookmarks, Downloads, Hidden browser and Signed-in sites, in that order, one list at a time; there is no key icon in the bar`, JSON.stringify(await panel.getByTestId('live-more-menu').locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')).filter((t) => /bookmarks|downloads|hidden|signins/.test(t)))) === JSON.stringify(['live-more-bookmarks', 'live-more-downloads', 'live-more-hidden', 'live-more-signins']) && /^Signed-in sites/.test((await panel.getByTestId('live-more-signins').innerText()).trim()) && (await panel.getByTestId('signins-link').count()) === 0 && (await panel.getByTestId('bookmark').count()) === 0);
		await page.screenshot({ path: path.join(SHOTS, `top-bar-${width}-more.png`) });
		await page.keyboard.press('Escape');
		await panel.getByTestId('live-more-menu').waitFor({ state: 'detached', timeout: 5000 });
		check(`${width}: Escape closes More and the focus is back on its button`, await panel.getByTestId('live-more').evaluate((el) => el === document.activeElement));
		check(`${width}: More closed: the still is gone`, await until(async () => (await panel.getByTestId('live-menu-still').count()) === 0));
		await agrees(`${width}: More closed: the page is back exactly over the live area, at the same rectangle`);

		// ---- the arrow button: the toolbar is Margin's own native overlay FLOATING over the page (no strip under it: the page area never changes)
		const rest = await areaBox();
		// OFF and ON must look different (owner, 2026-12-16): the state is a real attribute, and the paint, the ring and the size differ (state, not colours by name)
		const askLook = () => panel.getByTestId('ask-browser').evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { pressed: el.getAttribute('aria-pressed'), state: el.dataset.state, bg: cs.backgroundColor, ring: cs.boxShadow, border: cs.borderColor, w: r.width, h: r.height }; });

		await page.mouse.move(5, 5);
		const askOff = await askLook();

		await panel.getByTestId('ask-browser').click();
		await page.mouse.move(5, 5);
		await page.waitForTimeout(400);
		const askOn = await askLook();

		check(`${width}: the arrow button's state is a real attribute that flips (off ${askOff.pressed}/${askOff.state}, on ${askOn.pressed}/${askOn.state})`, askOff.pressed === 'false' && askOff.state === 'off' && askOn.pressed === 'true' && askOn.state === 'on');
		// ON keeps its cue while the button has the keyboard: the lit fill, the blue border and a ring, with the focus ring beside it (not instead of it)
		await page.keyboard.down('Shift'); // a key just pressed makes the next focus a keyboard focus (:focus-visible)
		await panel.getByTestId('ask-browser').evaluate((el) => el.focus());
		await page.keyboard.up('Shift');
		await page.waitForTimeout(250);
		const askFocus = await panel.getByTestId('ask-browser').evaluate((el) => { const cs = getComputedStyle(el); return { visible: el.matches(':focus-visible'), pressed: el.getAttribute('aria-pressed'), state: el.dataset.state, bg: cs.backgroundColor, border: cs.borderColor, ring: cs.boxShadow }; });

		check(`${width}: ON with the keyboard on it still reads as ON: attribute ${askFocus.pressed}/${askFocus.state}, same fill (${askFocus.bg}), blue border, and a different, offset focus ring (focus-visible ${askFocus.visible})`, askFocus.visible && askFocus.pressed === 'true' && askFocus.state === 'on' && askFocus.bg === askOn.bg && askFocus.border === askOn.border && /oklch\(0\.746[^)]*\) 0px 0px 0px 4px/.test(askFocus.ring), JSON.stringify(askFocus)); // the blue ring, moved out by the 2 px offset, whatever the theme's own focus colour is
		await panel.getByTestId('ask-browser').evaluate((el) => el.blur());
		check(`${width}: ON paints differently from OFF (background ${askOff.bg} vs ${askOn.bg}, ring ${askOff.ring === 'none'} vs ${askOn.ring !== 'none'}) and OFF has no fill`, askOff.bg !== askOn.bg && askOff.bg === 'rgba(0, 0, 0, 0)' && askOff.ring === 'none' && askOn.ring !== 'none');
		check(`${width}: the arrow button keeps its size (${Math.round(askOn.w)}x${Math.round(askOn.h)}) and is at least 44 px on touch widths`, askOn.w === askOff.w && (width > 768 || askOn.w >= 44) && (width > 768 || askOn.h >= 44));
		check(`${width}: the arrow button opens the toolbar (a native view)`, await until(async () => Boolean((await toolbar())?.visible)));
		await page.waitForTimeout(500);

		const open = await areaBox();

		check(`${width}: the arrow button is pressed, there is NO strip under the page (the area is ${Math.round(open.height)} px, was ${Math.round(rest.height)}) and no pick bar is in the chat page`, (await panel.getByTestId('ask-browser').getAttribute('aria-pressed')) === 'true' && Math.abs(open.height - rest.height) < 0.6 && (await panel.getByTestId('ask-live-strip').count()) === 0 && (await panel.getByTestId('ask-pick-bar').count()) === 0);
		check(`${width}: the hint is a small floating label of the toolbar (one line, role status), not a band, and no floating tip exists in the chat page`, /Click a block/.test((await ovText(app, 'toolbar', 'ov-hint')) ?? '') && (await ovAttr(app, 'toolbar', 'ov-hint', 'role')) === 'status' && (await page.locator('[role=tooltip]').count()) === 0);
		// the arrow button is a DARK rounded square with a blue arrow, pressed and while the pointer is still on it (the click left it there), never a pale fill
		const look = await panel.getByTestId('ask-browser').evaluate((el) => { const c = (css) => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number); const bg = c(getComputedStyle(el).backgroundColor); const ic = c(getComputedStyle(el.querySelector('svg')).color); return { dark: Math.max(...bg) < 90, blue: ic[2] > ic[0] + 60, round: parseFloat(getComputedStyle(el).borderRadius) >= 6, bg: bg.join(',') }; });
		check(`${width}: the pressed arrow button is a dark rounded square with a blue arrow (bg ${look.bg})`, look.dark && look.blue && look.round);
		check(`${width}: the toolbar is a dark rounded pill`, await ovEval(app, 'toolbar', "(() => { const t = document.querySelector('[data-testid=ov-toolbar]'); const c = (getComputedStyle(t).backgroundColor.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number); return Math.max(...c) < 60 && parseFloat(getComputedStyle(t).borderRadius) >= 10; })()"));
		await agrees(`${width}: toolbar open: the LIVE page still sits exactly over the live area (nothing hid it)`);
		await page.screenshot({ path: path.join(SHOTS, `top-bar-${width}-toolbar.png`) });

		// the toolbar's own menus are part of the overlay: the page stays live and in place under them, and they are never under the native page
		let menusTried = 0;

		for (const [trigger, menu] of [['ov-colour', 'ov-colour-menu'], ['ov-more', 'ov-more-menu']]) {
			menusTried += 1;
			await ovClick(app, 'toolbar', trigger);
			check(`${width}: the ${menu} opens`, await until(async () => Boolean(await ovBox(app, 'toolbar', menu))));
			await page.waitForTimeout(900);
			const same = await areaBox();

			check(`${width}: the ${menu} floats over the live page: the area did not move (${Math.round(same.height)} px) and the page is still on screen`, Math.abs(same.height - open.height) < 0.6 && !(await nativeGone()));
			await agrees(`${width}: ${menu} open: the live page sits exactly over the live area`);
			await ovKey(app, 'toolbar', 'Escape');
			check(`${width}: Escape closes the ${menu}`, await until(async () => !(await ovBox(app, 'toolbar', menu))));
		}

		check(`${width}: both of the toolbar's menus (colour and ...) were exercised (${menusTried} menus)`, menusTried === 2);

		// Add to chat with nothing picked: the page's words, one card
		const cards = () => page.getByTestId('ask-card').count();
		const n0 = await cards();

		await ovClick(app, 'toolbar', 'ov-add');
		await page.waitForFunction((k) => document.querySelectorAll('[data-testid=ask-card]').length === k, n0 + 1, { timeout: 20000 });
		check(`${width}: Add to chat with nothing picked made one card (${n0 + 1})`, (await cards()) === n0 + 1);
		await ovClick(app, 'toolbar', 'ov-close');
		check(`${width}: the X closes the toolbar, the arrow is no longer pressed and the page area is unchanged (${Math.round((await areaBox()).height)} = ${Math.round(rest.height)})`, (await until(async () => !(await toolbar())?.visible)) && (await panel.getByTestId('ask-browser').getAttribute('aria-pressed')) === 'false' && Math.abs((await areaBox()).height - rest.height) < 1.5);
		await agrees(`${width}: toolbar closed: the page sits exactly over the live area`);

		// ---- the narrowest panel: Forward (and Reload in the 44 px row) move into More; the address box keeps its room
		const wasWidth = (await panel.boundingBox()).width;

		await drag(700);
		const narrow = (await panel.boundingBox()).width;
		const addr = (await page.getByTestId('live-address-box').boundingBox()).width;
		const inBar = { forward: await page.getByTestId('live-forward').count(), key: await page.getByTestId('signins-link').count(), reload: await page.getByTestId('live-reload').count() };

		check(`${width}: in the narrowest panel (${Math.round(narrow)} px, was ${Math.round(wasWidth)}) Forward${wide ? '' : ' and Reload'} are in More, and the bar never has a key (bar has: ${JSON.stringify(inBar)})`, inBar.forward === 0 && inBar.key === 0 && (wide || inBar.reload === 0));
		check(`${width}: the address box keeps at least 104 px (${Math.round(addr)})`, addr >= 103.5);
		const cn = await controls();

		check(`${width}: narrowest panel: no overlap, nothing outside the row${cn.crossing.length || cn.outside.length ? ` (${cn.crossing.concat(cn.outside).join(', ')})` : ''}`, cn.crossing.length === 0 && cn.outside.length === 0);
		check(`${width}: narrowest panel: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
		// the narrowest panel folds Area, Pen, Rectangle and Text into the toolbar's ... menu: they must be reachable on a LIVE page (the menu is in the overlay, over the page)
		await panel.getByTestId('ask-browser').click();
		await until(async () => Boolean((await toolbar())?.visible));
		await page.waitForTimeout(700);
		// each of Area and Text is on the bar or (the narrowest panel folds the lesser tools) in the ... menu: both must be reachable, and neither may be under the native page
		const onBar = await Promise.all(['area', 'text'].map(async (n) => Boolean(await ovBox(app, 'toolbar', `ov-tool-${n}`))));

		if (onBar.some((v) => !v)) {
			await ovClick(app, 'toolbar', 'ov-more');
			await until(async () => Boolean(await ovBox(app, 'toolbar', 'ov-more-menu')));
			await page.waitForTimeout(500);
		}

		const reach = await Promise.all(['area', 'text'].map(async (n) => Boolean((await ovBox(app, 'toolbar', `ov-tool-${n}`)) || (await ovBox(app, 'toolbar', `ov-more-${n}`)))));
		const toolbarBox = (await toolbar())?.bounds;
		const paneBox = await panel.boundingBox();

		check(`${width}: narrowest panel: Area and Text are reachable (on the bar: ${onBar.join('/')}, the rest in the ... menu), the toolbar is inside the panel and the page is still live under it`, reach.every(Boolean) && toolbarBox.x >= paneBox.x - 1 && toolbarBox.x + toolbarBox.width <= paneBox.x + paneBox.width + 1 && !(await nativeGone()));
		await ovTool(app, 'area');
		await panel.getByTestId('ask-browser-frozen').waitFor({ timeout: 15000 });
		check(`${width}: narrowest panel: pressing Area on the live page froze it into a picture, and the native toolbar went away (the picture has its own pill)`, (await panel.getByTestId('ask-browser-frozen').count()) === 1 && (await until(async () => !(await toolbar())?.visible)));
		await panel.getByTestId('ask-browser-done').click();
		await panel.getByTestId('ask-browser-frozen').waitFor({ state: 'detached', timeout: 5000 });
		check(`${width}: Done brings the live page and the toolbar back`, await until(async () => Boolean((await toolbar())?.visible)));
		await ovClick(app, 'toolbar', 'ov-close');
		await until(async () => !(await toolbar())?.visible);
		await page.waitForTimeout(600);
		await panel.getByTestId('live-more').click();
		await panel.getByTestId('live-more-menu').waitFor({ timeout: 5000 });
		check(`${width}: More holds Forward${wide ? '' : ', Reload'} and the sign-ins`, (await panel.getByTestId('live-more-forward').count()) === 1 && (await panel.getByTestId('live-more-signins').count()) === 1 && (wide || (await panel.getByTestId('live-more-reload').count()) === 1));
		check(`${width}: narrowest panel, More open: the page is a still (the native page is hidden)`, await until(nativeGone));
		await page.screenshot({ path: path.join(SHOTS, `top-bar-${width}-narrow.png`) });
		await page.keyboard.press('Escape');
		await drag(-700);
		await agrees(`${width}: panel widened again: the page sits exactly over the live area`);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	console.log('bar heights:', heights.join(' | '));
	await app.close();
	server.close();
}

const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
