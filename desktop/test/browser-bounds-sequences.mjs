// The docked page must be EXACTLY over the panel body (data-testid live-area) after every sequence a person (or the agent)
// can put the window through, and when it cannot be, it must be HIDDEN (never shown at a stale rectangle).
// Each sequence is measured twice: SOON (about two frames plus one round trip to the main process) and LATE (after the
// slow safety nets). A sequence passes when, SOON, the native view either sits on the panel body within 1 px or is not
// showing at all, and LATE it sits on the panel body (hidden for good is a failure). The table at the end is what the pull request quotes.
// Local page only (about:blank, the app refuses local addresses on purpose). Off screen, throwaway store and profile.
import { electron } from './helpers/launch.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import { UI_RE } from './helpers/stack.mjs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const base = 'about:blank';
const rows = [];
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const app = await electron.launch({ args: [dir] });
const NATIVE = `// the page on show is the last view attached to the chat window (a page still loading has no address yet, so it cannot be found by address)
	const v = main.contentView.children.filter((c) => c.webContents).at(-1);
	if (!v) return null;
	const b = v.getBounds();
	return { ...b, shown: typeof v.getVisible === 'function' ? v.getVisible() : true, zoom: main.webContents.getZoomFactor(), content: main.getContentSize(), fs: main.isFullScreen(), min: main.isMinimized() };`;

/** what the view should be: the part of the panel body that is on screen, in window pixels */
async function measure(page) {
	const box = await page.evaluate(() => {
		const r = document.querySelector('[data-testid="live-area"]')?.getBoundingClientRect();

		return r ? { x: r.left, y: Math.max(0, r.top), right: r.right, bottom: Math.min(r.bottom, innerHeight) } : null;
	});
	const n = await inApp(app, NATIVE, base);

	if (!n) return { state: box ? 'detached' : 'none', ok: !box };
	const z = n.zoom;
	const want = box ? { x: box.x * z, y: box.y * z, right: Math.min(box.right * z, n.content[0]), bottom: Math.min(box.bottom * z, n.content[1]) } : null;
	const got = { x: n.x, y: n.y, right: n.x + n.width, bottom: n.y + n.height };
	const hidden = !n.shown || n.width === 0 || n.height === 0;

	if (!want) return { state: hidden ? 'hidden-no-panel' : `SHOWN-NO-PANEL ${JSON.stringify(got)}`, ok: hidden };
	const off = Object.keys(want).map((k) => Math.round(got[k] - want[k]));
	const same = off.every((d) => Math.abs(d) <= 1);

	return { state: same ? 'placed' : hidden ? 'hidden' : `WRONG off(x,y,r,b)=${off.join(',')}`, ok: same || hidden };
}

/** run `act`, measure soon (two frames and a bit) and late */
async function sequence(page, name, act) {
	await act();
	await page.waitForTimeout(120);
	const soon = await measure(page);

	await page.waitForTimeout(1500);
	const late = await measure(page);

	rows.push({ name, soon: soon.state, late: late.state });
	// soon: placed or (while it cannot be placed) hidden. late (1.5 s on): it must be PLACED. Hidden for good is a failure.
	check(`${name}`, soon.ok && late.ok && late.state !== 'hidden', `soon=${soon.state} late=${late.state}`);
}

const open = (page) => page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base).then(() => page.waitForSelector('[data-testid="live-area"]', { timeout: 20000 }));
const desktop = (page, action, args = {}) => page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);

try {
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	await setViewport(app, page, 1280, 800);
	await open(page);
	await page.waitForTimeout(800);
	await sequence(page, 'start: panel open at 1280', async () => {});
	// window resize
	for (const [w, h] of [[1600, 900], [900, 700], [1280, 800]]) await sequence(page, `window resized to ${w}x${h}`, () => setViewport(app, page, w, h, 0));
	// divider drag: several positions, the extremes, released outside the window
	const handle = () => page.getByTestId('side-panel-handle').boundingBox();
	const drag = async (dx, { outside = false } = {}) => {
		const h = await handle();
		const y = h.y + 40;

		await page.mouse.move(h.x + h.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(h.x + h.width / 2 + dx, y, { steps: 6 });
		if (outside) await page.mouse.move(-50, y, { steps: 3 });
		await page.mouse.up();
	};

	for (const dx of [-60, -200, 90, -2000, 2000, -120]) await sequence(page, `divider dragged by ${dx}`, () => drag(dx));
	await sequence(page, 'divider dragged left and released outside the window', () => drag(-80, { outside: true }));
	await sequence(page, 'divider dragged right and released outside the window', async () => { await page.mouse.move(5, 400); await drag(60, { outside: true }); });
	await sequence(page, 'divider double-click (reset width)', () => page.getByTestId('side-panel-handle').dblclick());
	// maximize and restore
	await sequence(page, 'panel maximized', () => page.getByTestId('side-panel-maximize').click());
	await sequence(page, 'maximized, then the window resized', () => setViewport(app, page, 1000, 700, 0));
	await sequence(page, 'maximized, window back to 1280', () => setViewport(app, page, 1280, 800, 0));
	await sequence(page, 'panel restored', () => page.getByTestId('side-panel-maximize').click());
	// close and reopen the panel
	await sequence(page, 'panel closed (view must be gone)', () => page.getByRole('button', { name: 'Close the side panel' }).click());
	await sequence(page, 'panel reopened', () => page.getByTestId('side-panel-toggle').click());
	// other side-panel tabs and back
	for (const t of ['files', 'tasks', 'context']) {
		await sequence(page, `switched to the ${t} tab`, () => page.getByTestId(`side-tab-${t}`).click());
		await sequence(page, `... and back to Browser (from ${t})`, () => page.getByTestId('side-tab-browser').click());
	}
	// routes (the chat column changes under the panel)
	for (const r of ['#/home', '#/models', '#/']) await sequence(page, `route ${r}`, () => page.evaluate((h) => { location.hash = h; }, r));
	await sequence(page, 'back on the chat page, panel opened on Browser', async () => { if (!(await page.getByTestId('live-area').count())) { await page.getByTestId('side-panel-toggle').click(); await page.getByTestId('side-tab-browser').click(); } });
	// Hidden browser toggle
	await sequence(page, 'Hidden browser toggled on', () => page.getByTestId('browser-mode').click());
	await sequence(page, 'Hidden browser toggled off', () => page.getByTestId('browser-mode').click());
	// zoom
	for (const z of [0.8, 1.5, 1]) await sequence(page, `zoom ${z}`, () => inApp(app, 'main.webContents.setZoomFactor(a[0]);', z));
	await sequence(page, 'zoom 1.5 then window resize', async () => { await inApp(app, 'main.webContents.setZoomFactor(1.5);'); await setViewport(app, page, 1100, 760, 0); });
	await sequence(page, 'zoom back to 1 and window 1280', async () => { await inApp(app, 'main.webContents.setZoomFactor(1);'); await setViewport(app, page, 1280, 800, 0); });
	await sequence(page, 'Cmd + zoom in key', async () => { await inApp(app, 'main.webContents.setZoomLevel(main.webContents.getZoomLevel() + 1);'); });
	await sequence(page, 'zoom reset (level 0)', async () => { await inApp(app, 'main.webContents.setZoomLevel(0);'); });
	// move the window / a display change
	await sequence(page, 'window moved', () => inApp(app, 'const [x, y] = main.getPosition(); main.setPosition(x + 137, y + 61);'));
	// full screen, minimize and restore
	await sequence(page, 'full screen entered', () => inApp(app, 'main.setFullScreen(true); await new Promise((r) => setTimeout(r, 1200));'));
	await sequence(page, 'full screen left', () => inApp(app, 'main.setFullScreen(false); await new Promise((r) => setTimeout(r, 1200));'));
	await sequence(page, 'window minimized then restored', () => inApp(app, 'main.minimize(); await new Promise((r) => setTimeout(r, 600)); main.restore(); await new Promise((r) => setTimeout(r, 600));'));
	await sequence(page, 'window hidden then shown (sleep / wake)', () => inApp(app, 'main.hide(); await new Promise((r) => setTimeout(r, 600)); main.showInactive(); await new Promise((r) => setTimeout(r, 300));'));
	// the person takes over, then hands back
	await sequence(page, 'person takes over', () => inApp(app, 'global.__desktop.agentBrowser.menu.toggleControl();'));
	await sequence(page, 'person hands back', () => inApp(app, 'global.__desktop.agentBrowser.menu.toggleControl();'));
	// tabs open and close
	for (const t of [1, 2, 3, 4]) await sequence(page, `tab ${t + 1} opened`, () => desktop(page, 'open', { url: base }));
	const list = await desktop(page, 'tabs');

	await sequence(page, 'tab closed', () => desktop(page, 'close', { tab: list.tabs[list.tabs.length - 1].tab }));
	await sequence(page, 'switched to the first tab', () => desktop(page, 'show-tab', { tab: list.tabs[0].tab }));
	// renderer reload while docked
	await sequence(page, 'chat page reloaded while docked (panel starts closed)', async () => { await page.reload(); await page.waitForTimeout(3500); });
	await sequence(page, '... panel opened again after the reload', () => page.getByTestId('side-panel-toggle').click());
	await sequence(page, 'reload again with the panel open, then wait', async () => { await page.reload(); await page.waitForTimeout(3500); await page.getByTestId('side-panel-toggle').click(); });
	// the panel is closed, then the agent opens a page: it docks later
	await page.getByRole('button', { name: 'Close the side panel' }).click();
	await page.waitForTimeout(500);
	await sequence(page, 'panel closed, the agent opens a page (the panel opens by itself)', () => desktop(page, 'open', { url: base }));
	await sequence(page, 'window resized right after the panel opened', () => setViewport(app, page, 1500, 820, 0));
	// the screenshot's state: panel maximized, sidebar collapsed, the window then changes size
	await setViewport(app, page, 1000, 700, 0);
	await sequence(page, 'maximized + sidebar collapsed in a small window', async () => { await page.getByTestId('side-panel-maximize').click(); await page.keyboard.press('Meta+b'); });
	await sequence(page, '... window grown to 1500x900', () => setViewport(app, page, 1500, 900, 0));
	await sequence(page, '... sidebar shown again', () => page.keyboard.press('Meta+b'));
	await sequence(page, '... window shrunk to 1000x700', () => setViewport(app, page, 1000, 700, 0));
	await sequence(page, 'window hidden, resized while hidden, then shown', async () => { await inApp(app, 'main.hide(); main.setContentSize(1400, 880); await new Promise((r) => setTimeout(r, 500)); main.showInactive();'); });
	await sequence(page, 'window minimized, resized while minimized, then restored', async () => { await inApp(app, 'main.minimize(); await new Promise((r) => setTimeout(r, 400)); main.setContentSize(1100, 720); await new Promise((r) => setTimeout(r, 300)); main.restore();'); });
	await sequence(page, 'full screen entered with the panel maximized', () => inApp(app, 'main.setFullScreen(true); await new Promise((r) => setTimeout(r, 1200));'));
	await sequence(page, 'sidebar toggled in full screen', () => page.keyboard.press('Meta+b'));
	await sequence(page, 'full screen left', () => inApp(app, 'main.setFullScreen(false); await new Promise((r) => setTimeout(r, 1200));'));
	// a rectangle measured in ANOTHER window size (what a stale one is): the page must hide, never show there
	await setViewport(app, page, 1280, 800, 300);
	// (the page repeats the true rectangle every second, so one try can be corrected before it is looked at: six tries, each must hold)
	for (const n of [1, 2, 3, 4, 5, 6]) {
		await sequence(page, `a rectangle from another window size reaches the desktop app (stale, try ${n}): hidden or corrected within 400 ms`, async () => {
			await desktop(page, 'dock', { x: 32, y: 590, width: 984, height: 300, vw: 1000, vh: 700 });
			await page.waitForTimeout(230);
		});
		await page.waitForTimeout(137 * n);
	}
	// a hung page: nothing says the rectangle for 5 s, so the page is hidden, then comes back when the page answers again
	const frozenPage = page.evaluate(() => { const end = Date.now() + 6500; while (Date.now() < end); return true; });
	await page.waitForTimeout(5800);
	const hungState = await inApp(app, NATIVE, base); // read from the main process: the chat page cannot answer while it is hung
	const during = { state: hungState && !hungState.shown ? 'hidden' : 'SHOWN' };

	await frozenPage;
	check('the page is hidden while the chat page says nothing for 5 s (hung or reloading)', hungState && (!hungState.shown || hungState.width === 0), JSON.stringify(hungState));
	rows.push({ name: 'chat page hung 6.5 s (no rectangle heard)', soon: during.state, late: 'see next row' });
	await sequence(page, '... and back in place once the chat page answers again', async () => { await page.waitForTimeout(1200); });
	// a drag that never gets its pointer-up because the panel went away in the middle of it
	await sequence(page, 'panel closed with the shortcut in the middle of a divider drag, then reopened', async () => {
		const h = await handle();

		await page.mouse.move(h.x + h.width / 2, h.y + 40);
		await page.mouse.down();
		await page.mouse.move(h.x - 40, h.y + 40, { steps: 3 });
		await page.keyboard.press('Meta+j');
		await page.mouse.up();
		await page.waitForTimeout(300);
		await page.keyboard.press('Meta+j');
		await page.waitForSelector('[data-testid="live-area"]', { timeout: 10000 });
	});
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
}
console.log('\n| sequence | soon | late |\n|---|---|---|');
for (const r of rows) console.log(`| ${r.name} | ${r.soon} | ${r.late} |`);
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
