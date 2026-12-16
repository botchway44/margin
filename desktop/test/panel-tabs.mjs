// The side panel as ONE tab strip (docs/plans/panel-tabs.md, slice 1), in the REAL Electron app on a THROWAWAY stack (helpers/stack-scripted-sandbox.mjs: its own store, data folder, ports;
// never :8123 / :8124 / ~/.margin). Build the chat page first (cd ui/apps/chat && npm run build). The page is a LOCAL fixture on a throwaway 127.0.0.1 server, put into the tab from the main
// process (the browser's own address guard refuses localhost, which stays so).
// At 1440, 1024 and 768 (the strip is a row of tabs from 1024 px and one button with a list below it); at 390 a phone has no side panel: that is asserted, with no overflow. It asserts STATE
// (the strip's `data-tabs` and `data-active`, the desktop app's own tabs, the native page's bounds), never page text:
//   - a chat with no tab shows the empty state (the + choices and where the views are); the + is a plain menu (Browser tab, a line, File..., and NO Board row: it does not exist yet);
//   - from the +: a Browser tab (the desktop app has one more tab and it is the page on show), then File... opens the Files list as a tab, and picking a file opens it as a tab of its own;
//   - from the views button: Context (a closable tab); Hidden browser is in the browser's three-dots menu, not in the views menu;
//   - switching tabs: only a browser tab has a native page, and its bounds equal the live area (x zoom) within 1.5 px; leaving it parks the page;
//   - with a browser tab on screen and each menu open (+, views, the tab list under 1024 px): the menu FLOATS over the page (the page area and the strip do not move), the native page is hidden and a still of it is shown (never over the menu, sampled), and after Esc the live page is back at the same rectangle;
//   - closing a browser tab closes it on the desktop app; closing down to the last tab leaves the empty state, the panel still open;
//   - per chat: another chat is clean, coming back restores the strip; a reload keeps it; after a RELAUNCH of the app the strip comes back with its browser page matched;
//   - no horizontal overflow, 44 px targets under 1024 px, and the strip's row is one fixed height.
// Run: node desktop/test/panel-tabs.mjs   (PANELTABS_ONLY=1440 limits the widths; PANELTABS_SHOTS=dir keeps screenshots; PANELTABS_NO_RELAUNCH=1 skips the relaunch)
import { electron } from './helpers/launch.mjs';
import { activeTab, openTabs, openView, showAllFiles } from './helpers/panel.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const post = (p, body) => fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));
const id = () => crypto.randomUUID();
const SHOTS = process.env.PANELTABS_SHOTS || os.tmpdir();
const ONLY = process.env.PANELTABS_ONLY?.split(',');
const WORK = path.join(DATA, 'sandbox', 'work');
const FILE = 'strip-note.md';

fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(path.join(WORK, FILE), '# Strip note\n\na file opened as a tab of its own\n');

const server = http.createServer((req, res) => {
	if (!req.url.startsWith('/markup-page')) return res.writeHead(404).end();
	res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'markup-page.html')));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const PAGE_URL = `${base}/markup-page.html`;

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-panel-tabs-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	return conv;
}

const records = async () => {
	const text = (await (await fetch(`${STORE}/api/prefs`)).json()).items['Margin.panelByChat'];

	return text ? Object.fromEntries(JSON.parse(text).chats.map((c) => [c.key, c])) : {};
};
const until = async (check_, ms = 10000) => {
	const end = Date.now() + ms;

	while (Date.now() < end) {
		if (await check_()) return true;

		await new Promise((r) => setTimeout(r, 150));
	}

	return false;
};

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
let app = await launch();
const NATIVE = `const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); return v ? { ...v.getBounds(), shown: v.getVisible(), zoom: main.webContents.getZoomFactor(), content: main.getContentSize() } : null;`;
/** every native browser page docked in the window (any address): the bounds a menu must stay clear of */
const ANY_NATIVE = `return main.contentView.children.filter((c) => c.webContents && c.getVisible() && c.getBounds().width > 0 && c.webContents.getURL() !== process.env.LLAMA_UI_URL).map((c) => ({ ...c.getBounds(), zoom: main.webContents.getZoomFactor() }));`;

try {
	let page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	const panel = () => page.getByTestId('side-panel');
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const desk = (action, args = {}) => page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 1000);
	};
	const strip = () => page.getByTestId('side-strip');
	const stripBox = () => strip().boundingBox();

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

	/** the native page is not on show (parked or gone) */
	const nativeGone = async () => { const n = await inApp(app, NATIVE, base); return !n || !n.shown || n.width === 0 || n.height === 0; };

	/** how far a menu's box and any native page cross (px of overlap on the smaller side; 0 = clear), measured in the same breath */
	async function overlap(testid) {
		const b = await page.getByTestId(testid).boundingBox();
		const natives = await inApp(app, ANY_NATIVE);

		if (!b) return -1;

		return Math.max(0, ...natives.map((n) => { const z = n.zoom; const ix = Math.min((b.x + b.width) * z, n.x + n.width) - Math.max(b.x * z, n.x); const iy = Math.min((b.y + b.height) * z, n.y + n.height) - Math.max(b.y * z, n.y); return ix > 1 && iy > 1 ? Math.min(ix, iy) : 0; }));
	}

	/**
	 * open a menu from its button over a browser tab: it FLOATS (the page area and the strip do not move, the menu box is inside the panel and over the page), the native page is hidden from the first
	 * moments on (never over the menu: sampled at 60/260/1660 ms) and a still of it is shown, and after Esc the live page is back at the same rectangle within 1.5 px
	 */
	async function menuClear(label, button, menu) {
		const area = await page.getByTestId('live-area').boundingBox();
		const bar = await stripBox();

		await page.getByTestId(button).click();
		await page.getByTestId(menu).waitFor({ timeout: 5000 });
		const samples = [];

		for (const wait of [60, 200, 1400]) { await page.waitForTimeout(wait); samples.push(await overlap(menu)); }

		check(`${label}: the native page never overlaps the open menu (overlap px at 60/260/1660 ms: ${samples.join('/')})`, samples.every((s) => s === 0));
		const m = await page.getByTestId(menu).boundingBox();
		const p = await panel().boundingBox();
		const now = await page.getByTestId('live-area').boundingBox();

		check(`${label}: the menu floats: the page area (${Math.round(now.height)} px) and the strip did not move, the menu is inside the panel, under the strip and over the content`, Math.abs(now.height - area.height) < 0.6 && Math.abs(now.y - area.y) < 0.6 && Math.abs((await stripBox()).height - bar.height) < 0.6 && m.x >= p.x - 0.5 && m.x + m.width <= p.x + p.width + 0.5 && m.y >= bar.y + bar.height - 0.5 && m.y + m.height > bar.y + bar.height + 10 && (await page.getByTestId(menu).evaluate((el) => getComputedStyle(el.closest('[data-testid="panel-menu-anchor"] > div')).position)) === 'absolute');
		check(`${label}: with the menu open the native page is hidden and a still of it is shown`, (await until(nativeGone)) && (await page.getByTestId('live-menu-still').count()) === 1);
		await page.screenshot({ path: path.join(SHOTS, `panel-tabs-${label.replace(/\W+/g, '-')}-menu.png`) });
		await page.keyboard.press('Escape');
		await page.getByTestId(menu).waitFor({ state: 'detached', timeout: 5000 });
		check(`${label}: menu closed: the still is gone`, await until(async () => (await page.getByTestId('live-menu-still').count()) === 0));
		await agrees(`${label}: menu closed: the live page is back exactly over the live area, at the same rectangle`);
	}

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !ONLY || ONLY.includes(String(w)))) {
		const wide = width >= 1024;
		const touch = width <= 768;
		const label = String(width);
		const a = await seed(`a${label}`);
		const b = await seed(`b${label}`);

		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${a}`, true);

		if (width <= 430) {
			check(`${label}: a phone offers no side panel, so no strip`, (await panel().count()) === 0 && (await strip().count()) === 0);
			check(`${label}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
			await page.screenshot({ path: path.join(SHOTS, `panel-tabs-${width}.png`) });
			continue;
		}

		// ---- the empty state: a chat with no tab
		await page.getByTestId('side-panel-toggle').click();
		await panel().waitFor({ timeout: 10000 });
		const row = await stripBox();

		check(`${label}: a chat with no tab shows the empty state: the + choices, no Board, and where the views are`, (await activeTab(page)) === '' && (await page.getByTestId('panel-empty').count()) === 1 && (await page.getByTestId('panel-empty-browser').count()) === 1 && (await page.getByTestId('panel-empty-file').count()) === 1 && (await page.getByTestId('panel-empty-board').count()) === 0 && /views/i.test((await page.getByTestId('panel-empty').innerHTML()) ?? ''));
		check(`${label}: the strip row is one fixed height (${Math.round(row.height)} px, ${wide ? '40' : '52'} expected)`, Math.abs(row.height - (wide ? 41 : 53)) < 1.2);
		check(`${label}: no horizontal overflow with the empty panel`, (await overflow()) <= 0);

		// ---- the + : a plain menu
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-menu').waitFor({ timeout: 5000 });
		const rows = await page.getByTestId('panel-new-menu').locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
		const lineBeforeLast = await page.getByTestId('panel-new-menu').evaluate((m) => m.children[1]?.getAttribute('role') === 'separator' && m.children.length === 3);

		check(`${label}: + is a plain menu: Browser tab, a line, File... and no Board row (${rows.join(', ')})`, JSON.stringify(rows) === JSON.stringify(['panel-new-browser', 'panel-new-file']) && lineBeforeLast && (await page.getByTestId('panel-new-board').count()) === 0 && (await page.getByTestId('panel-new-menu').getAttribute('role')) === 'menu');
		check(`${label}: the menu opens inside the panel and the focus is on its first row`, (await page.getByTestId('panel-new-menu').evaluate((m) => m.closest('[data-testid=side-panel]') !== null)) && (await page.getByTestId('panel-new-browser').evaluate((el) => el === document.activeElement)));

		if (touch) {
			const small = await page.getByTestId('panel-new-menu').locator('[role=menuitem]').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).length);

			check(`${label}: the menu rows are 44 px tall on a touch width`, small === 0);
		}

		await page.keyboard.press('Escape');
		await page.getByTestId('panel-new-menu').waitFor({ state: 'detached', timeout: 5000 });
		check(`${label}: Esc closes the menu and the + takes the focus back`, await page.getByTestId('panel-new').evaluate((el) => el === document.activeElement));

		// ---- a Browser tab from the +
		const before = (await desk('tabs')).tabs.length;

		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-browser').click();
		await page.getByTestId('live-browser').waitFor({ timeout: 15000 });
		await page.waitForTimeout(2200);
		const opened = (await desk('tabs')).tabs;

		check(`${label}: Browser tab made one page on the desktop app (${before} -> ${opened.length}) and it is the tab on show`, opened.length === before + 1 && (await activeTab(page)) === 'browser' && JSON.stringify(await openTabs(page)) === JSON.stringify(['browser']));
		check(`${label}: with a browser tab on screen the address row shows (${(await page.getByTestId('live-address').count()) === 1}) and the cursor is in the address box`, (await page.getByTestId('live-address').evaluate((el) => el === document.activeElement)));
		await inApp(app, 'const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL() === "about:blank"); if (!v) return; const wc = v.webContents; wc.session.webRequest.onBeforeRequest(null); await wc.session.setProxy({ mode: "direct" }); await wc.loadURL(a[0]);', PAGE_URL);
		await page.waitForTimeout(2200);
		await agrees(`${label}: a browser tab: the page sits exactly over the live area`);
		check(`${label}: Hidden browser is in the browser's three-dots menu`, await (async () => { await page.getByTestId('live-more').click(); await page.getByTestId('live-more-menu').waitFor({ timeout: 5000 }); const has = (await page.getByTestId('live-more-hidden').count()) === 1; await page.keyboard.press('Escape'); await page.getByTestId('live-more-menu').waitFor({ state: 'detached', timeout: 5000 }); return has; })());

		// ---- the native page never overlaps a menu (the + and the views button; under 1024 px the tab list too)
		await menuClear(`${label} +`, 'panel-new', 'panel-new-menu');
		await menuClear(`${label} views`, 'panel-views', 'panel-views-menu');

		if (!wide) {
			await menuClear(`${label} tab list`, 'side-tabs-button', 'side-tabs-menu');
			const small = await page.evaluate(() => ['panel-new', 'panel-views', 'side-panel-maximize', 'side-panel-close', 'side-tabs-button'].map((t) => [t, document.querySelector(`[data-testid="${t}"]`)?.getBoundingClientRect()]).filter(([, r]) => !r || r.height < 43.5 || r.width < 43.5).map(([t]) => t));

			check(`${label}: every strip button is at least 44 px${small.length ? ` (${small.join(', ')})` : ''}`, small.length === 0);
		}

		// ---- the views menu: Files, Tasks, Context, Logs (no Hidden browser, no Runs here)
		await page.getByTestId('panel-views').click();
		await page.getByTestId('panel-views-menu').waitFor({ timeout: 5000 });
		const views = await page.getByTestId('panel-views-menu').locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

		check(`${label}: the views menu lists Files, Tasks, Context and Logs only (${views.join(', ')})`, JSON.stringify(views) === JSON.stringify(['panel-view-files', 'panel-view-tasks', 'panel-view-context', 'panel-view-logs']));
		await page.keyboard.press('Escape');
		await page.getByTestId('panel-views-menu').waitFor({ state: 'detached', timeout: 5000 });

		// ---- File... opens the Files list as a tab; a picked file is a tab of its own
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-file').click();
		await page.getByTestId('side-files').waitFor({ timeout: 15000 });
		check(`${label}: File... opens the Files list as a tab, after the browser tab (${(await openTabs(page)).join(',')})`, (await activeTab(page)) === 'files' && JSON.stringify(await openTabs(page)) === JSON.stringify(['browser', 'files']));
		check(`${label}: leaving the browser tab parks its native page`, await until(nativeGone));
		await showAllFiles(page); // the file is in the sandbox folder, not this chat's own
		await page.getByTestId('side-file').filter({ hasText: FILE }).first().click();
		await page.getByTestId('artifact-viewer').waitFor({ timeout: 15000 });
		check(`${label}: picking a file opens it as a tab of its own, the list stays a tab (${(await openTabs(page)).join(',')})`, (await activeTab(page)) === 'file' && JSON.stringify(await openTabs(page)) === JSON.stringify(['browser', 'files', 'file']));

		// ---- a view from the views button
		await openView(page, 'context');
		await page.getByTestId('side-context').waitFor({ timeout: 15000 });
		check(`${label}: Context from the views button is a closable tab (${(await openTabs(page)).join(',')})`, (await activeTab(page)) === 'context' && (await openTabs(page)).join() === 'browser,files,file,context');
		await openView(page, 'context');
		check(`${label}: choosing a view again selects it, never a second tab`, (await openTabs(page)).filter((t) => t === 'context').length === 1);

		// ---- switching: back to the browser tab puts the page back over the live area
		if (wide) await page.locator('[data-testid=side-tab-browser]').first().click();
		else { await page.getByTestId('side-tabs-button').click(); await page.locator('[data-tab^="b"]').first().click(); }
		await page.getByTestId('live-area').waitFor({ timeout: 10000 });
		check(`${label}: the browser tab is on show again`, (await activeTab(page)) === 'browser');
		await agrees(`${label}: back on the browser tab: the page sits exactly over the live area`);
		check(`${label}: no horizontal overflow with five tabs (${await overflow()}px)`, (await overflow()) <= 0);
		await page.screenshot({ path: path.join(SHOTS, `panel-tabs-${width}-browser.png`) });

		// ---- the record kept for this chat
		check(`${label}: the record for this chat lists the tabs in order (a browser page as a bare place) and the active one`, await until(async () => { const r = (await records())[a]; return r?.open === true && r.tabs?.map((t) => t.kind).join() === 'browser,view,file,view' && r.tabs[r.active]?.kind === 'browser' && r.tabs[0].path === null; }));

		// ---- another chat is clean; coming back restores the strip; a reload keeps it
		await go(`#/chat/${b}`);
		check(`${label}: another chat is clean: no panel, no tab`, (await panel().count()) === 0);
		await go(`#/chat/${a}`);
		await page.waitForTimeout(1500);
		check(`${label}: back in the first chat the strip is as it was (${(await openTabs(page)).join(',')})`, (await openTabs(page)).join() === 'browser,files,file,context' && (await activeTab(page)) === 'browser');
		await go(`#/chat/${a}`, true);
		await page.waitForTimeout(1500);
		check(`${label}: after a reload the strip is the same (${(await openTabs(page)).join(',')})`, (await openTabs(page)).join() === 'browser,files,file,context' && (await activeTab(page)) === 'browser');
		await agrees(`${label}: after the reload the page is over the live area again`);

		// ---- a relaunch of the whole app (once): the strip comes back, the browser place is matched to the desktop app's own saved tab
		if (width === 1440 && !process.env.PANELTABS_NO_RELAUNCH) {
			await app.close();
			app = await launch();
			page = await app.firstWindow();
			await page.waitForURL(UI_RE, { timeout: 60000 });
			await page.waitForTimeout(3000);
			await setViewport(app, page, width, height, 600);
			await go(`#/chat/${a}`, true);
			await page.waitForTimeout(2500);
			const back = await desk('tabs');

			check(`${label}: after a relaunch the strip comes back in the same order (${(await openTabs(page)).join(',')}) with the one browser page matched (${back.tabs.length} on the desktop app)`, (await openTabs(page)).join() === 'browser,files,file,context' && back.tabs.length === 1 && (await activeTab(page)) === 'browser');
		}

		// ---- closing: a browser tab closes on the desktop app too; down to the empty state, the panel still open
		await page.screenshot({ path: path.join(SHOTS, `panel-tabs-${width}-strip.png`) });

		if (wide) {
			const closes = page.getByTestId('side-tab-close');

			for (let n = (await closes.count()) - 1; n >= 0; n--) { await closes.nth(n).click(); await page.waitForTimeout(500); }
		} else {
			for (let n = 0; n < 6 && (await openTabs(page)).length > 0; n++) {
				await page.getByTestId('side-tabs-button').click();
				await page.getByTestId('side-tabs-menu').waitFor({ timeout: 5000 });
				await page.getByTestId('side-tabs-menu').getByRole('button', { name: /^Close / }).first().click();
				// the list stays open after an x (the pointer path): its own button closes it, or it closed itself with the last tab
				if (await page.getByTestId('side-tabs-menu').count()) await page.getByTestId('side-tabs-button').click();
				await page.waitForTimeout(500);
			}
		}

		await page.waitForTimeout(1500);
		check(`${label}: closed down to nothing: the empty state shows and the panel is still open`, (await openTabs(page)).length === 0 && (await page.getByTestId('panel-empty').count()) === 1 && (await panel().count()) === 1);
		check(`${label}: closing the browser tab closed its page on the desktop app (${(await desk('tabs')).tabs.length} left)`, (await desk('tabs')).tabs.length === 0);
		check(`${label}: with no browser tab the native page is gone`, await until(nativeGone));
		check(`${label}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
		await page.getByRole('button', { name: 'Close the side panel' }).click();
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

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
