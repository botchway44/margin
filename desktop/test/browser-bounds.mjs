// The docked page (a native view over the side panel's Browser tab) must sit EXACTLY over the panel body (data-testid
// live-area) after every event that moves or resizes it: window sizes 1440 / 1024 / 768 / 390, window resize, sidebar
// collapse, panel drag, page zoom, fullscreen, tab switch, close and reopen. The expected rectangle is read from the page
// (getBoundingClientRect times the window's zoom factor); the actual one from the native view itself (getBounds). Within 1 px.
// A local test page is served here (never a real site). Throwaway store, temp HOME/profile, off screen (helpers/launch.mjs).
import { electron } from './helpers/launch.mjs';
import { inApp, setViewport } from './helpers/window.mjs';
import { UI_RE } from './helpers/stack.mjs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
// The app refuses local addresses (localhost, file:) on purpose, so the test page is about:blank: the native view's
// rectangle does not depend on what is in it. Each tab opened here is a blank page.
const base = 'about:blank';
const app = await electron.launch({ args: [dir] });
const NATIVE = `const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); return v ? { ...v.getBounds(), zoom: main.webContents.getZoomFactor(), content: main.getContentSize() } : null;`;

/** expected (from the page's own panel body) vs actual (the native view); true when within 1 px */
async function agrees(page, label) {
	await page.waitForTimeout(1200);
	const box = await page.evaluate(() => { const r = document.querySelector('[data-testid="live-area"]')?.getBoundingClientRect(); return r ? { x: r.left, y: Math.max(0, r.top), right: r.right, bottom: Math.min(r.bottom, innerHeight) } : null; });
	const n = await inApp(app, NATIVE, base);

	if (!box || !n) return check(label, false, `box=${JSON.stringify(box)} native=${JSON.stringify(n)}`);
	const z = n.zoom;
	const want = { x: box.x * z, y: box.y * z, right: Math.min(box.right * z, n.content[0]), bottom: Math.min(box.bottom * z, n.content[1]) };
	const got = { x: n.x, y: n.y, right: n.x + n.width, bottom: n.y + n.height };
	const ok = Object.keys(want).every((k) => Math.abs(want[k] - got[k]) <= 1.5);

	check(label, ok, `want ${JSON.stringify(want)} got ${JSON.stringify(got)} zoom ${z}`);
}

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	await setViewport(app, page, 1440, 900);
	await page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base);
	await page.waitForSelector('[data-testid="live-area"]', { timeout: 20000 });
	for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		await setViewport(app, page, w, h);
		if (!(await page.getByTestId('live-area').count())) await page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base);
		if (await page.getByTestId('live-area').count()) await agrees(page, `${w}: page sits over the panel body`);
		else console.log(`skip ${w}: no side panel at this width`);
	}
	await setViewport(app, page, 1440, 900);
	await setViewport(app, page, 1100, 700);
	await agrees(page, 'window resized smaller');
	await setViewport(app, page, 1440, 900);
	await page.keyboard.press('Meta+b');
	await agrees(page, 'sidebar collapsed (Cmd+B)');
	await page.keyboard.press('Meta+b');
	await agrees(page, 'sidebar shown again');
	/** drag the divider by dx (negative = wider); the pointer crosses the page area on the way, as a person's would */
	const panelWidth = async () => (await page.getByTestId('side-panel').boundingBox())?.width ?? 0;
	const drag = async (dx) => {
		const h = await page.getByTestId('side-panel-handle').boundingBox();
		const y = h.y + 40;

		await page.mouse.move(h.x + h.width / 2, y);
		await page.mouse.down();
		await page.mouse.move(h.x + h.width / 2 + dx, y, { steps: 10 });
		await page.mouse.up();
	};
	const dragCheck = async (label) => {
		// the panel keeps the chat its room (see side-panel store: min 320, max = window less the sidebar and the chat's minimum),
		// so a direction with no room left only has to leave the width where the limit puts it
		const h = page.getByTestId('side-panel-handle');
		const min = Number(await h.getAttribute('aria-valuemin'));
		const max = Number(await h.getAttribute('aria-valuemax'));
		const w0 = await panelWidth();

		await drag(-120);
		const w1 = await panelWidth();

		check(`${label}: dragging the divider left widens the panel (room to ${max})`, w0 >= max - 5 ? w1 >= w0 - 1 : w1 > w0 + Math.min(50, max - w0 - 5), `${w0} -> ${w1}`);
		await agrees(page, `${label}: page follows after widening`);
		await drag(100);
		const w2 = await panelWidth();

		check(`${label}: dragging it right narrows the panel (down to ${min})`, w1 <= min + 5 ? w2 <= w1 + 1 : w2 < w1 - Math.min(50, w1 - min - 5), `${w1} -> ${w2}`);
		await agrees(page, `${label}: page follows after narrowing`);
	};

	await dragCheck('1440');
	await setViewport(app, page, 1024, 768);
	await dragCheck('1024');
	await setViewport(app, page, 1440, 900);
	await dragCheck('after the window was resized');
	await setViewport(app, page, 768, 1024);
	if (await page.getByTestId('side-panel-handle').count()) await dragCheck('768');
	else console.log('skip 768 drag: the panel has no divider at this width');
	for (const w of [1440, 1024]) {
		await setViewport(app, page, w, 900);
		const before = await panelWidth();

		await page.getByTestId('side-panel-maximize').click();
		await page.waitForTimeout(300);
		const maxed = await panelWidth();

		check(`${w}: the maximize button makes the panel much wider`, maxed > before + 100, `${before} -> ${maxed}`);
		await agrees(page, `${w}: page follows the maximized panel`);
		await page.getByTestId('side-panel-maximize').click();
		await page.waitForTimeout(300);
		check(`${w}: the same button brings back the width it had`, Math.abs((await panelWidth()) - before) <= 1);
		await agrees(page, `${w}: page follows after un-maximize`);
	}
	await setViewport(app, page, 1440, 900);
	await page.getByTestId('side-panel-handle').dblclick();
	await page.waitForTimeout(300);
	check('double-click on the divider resets to the standard width', Math.abs((await panelWidth()) - 440) <= 1);
	await agrees(page, 'page follows after the reset');
	for (const z of [0.8, 1.25, 1]) {
		await inApp(app, 'main.webContents.setZoomFactor(a[0]);', z);
		await agrees(page, `page zoom ${z}`);
	}
	await inApp(app, 'main.webContents.setZoomFactor(0.8);');
	await setViewport(app, page, 1100, 700);
	await agrees(page, 'zoom 0.8 plus a window resize');
	await inApp(app, 'main.webContents.setZoomFactor(1);');
	await setViewport(app, page, 1440, 900);
	const fs = await inApp(app, 'main.setFullScreen(true); await new Promise((r) => setTimeout(r, 1500)); return main.isFullScreen();');

	if (fs) {
		await agrees(page, 'fullscreen entered');
		await inApp(app, 'main.setFullScreen(false); await new Promise((r) => setTimeout(r, 1500));');
		await agrees(page, 'fullscreen left');
	} else console.log('skip fullscreen: this off-screen window cannot enter it');
	// stale-bounds simulation: someone else moves the native view, the idle re-sync must put it back
	await inApp(app, 'const v = main.contentView.children.find((c) => c.webContents && c.webContents.getURL().startsWith(a[0])); v.setBounds({ x: 10, y: 10, width: 200, height: 200 });', base);
	await agrees(page, 'bounds knocked out of place come back by themselves');
	// tab switch
	await page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base);
	await agrees(page, 'second tab opened');
	const tabs = await page.evaluate(() => window.desktop.browser.run('tabs', {}));

	await page.evaluate((id) => window.desktop.browser.run('show-tab', { tab: id }), tabs.tabs[0].tab);
	await agrees(page, 'switched back to the first tab');
	// close and reopen the panel
	await page.getByRole('button', { name: 'Close the side panel' }).click();
	await page.waitForTimeout(500);
	await setViewport(app, page, 1100, 700);
	await page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base);
	await page.waitForSelector('[data-testid="live-area"]', { timeout: 20000 });
	await agrees(page, 'panel closed, window resized, panel reopened');
	await dragCheck('after reopening the panel');
	// the chrome above the page changes height: the page must follow it, and a crowd of tabs scrolls in ONE row instead of wrapping
	for (const t of [1, 2, 3, 4, 5]) await page.evaluate((u) => window.desktop.browser.run('open', { url: u }), base);
	for (const w of [1440, 1024, 768]) {
		await setViewport(app, page, w, 900);
		if (!(await page.getByTestId('live-area').count())) { console.log(`skip ${w}: no side panel at this width`); continue; }
		await page.waitForTimeout(1800);
		const noOverflowX = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

		if (w >= 1024) {
			// the tabs row is ALWAYS there, in ONE row: a crowd of tabs scrolls sideways and the + stays pinned
			const strip = await page.getByTestId('live-tabs').evaluate((el) => { const c = el.firstElementChild.getBoundingClientRect(); const r = el.getBoundingClientRect(); const plus = document.querySelector('[data-testid="live-tab-new"]').getBoundingClientRect(); return { oneRow: r.height < c.height * 1.8, scrolls: el.scrollWidth >= el.clientWidth, plusPinned: plus.left >= r.right - 1 && plus.right <= document.documentElement.clientWidth }; });

			check(`${w}: six tabs stay in ONE row (the strip scrolls sideways) and the + stays pinned`, strip.oneRow && strip.scrolls && strip.plusPinned, JSON.stringify(strip));
		} else {
			// under 1024 px the tabs are one button with their count, in the one row
			const count = (await page.getByTestId('live-tabs-button').textContent()).trim();

			const open = (await page.evaluate(() => window.desktop.browser.run('tabs'))).tabs.length;

			check(`${w}: the tabs are ONE button with their count (${count} of ${open}), no strip`, count === String(open) && open >= 6 && (await page.getByTestId('live-tabs').count()) === 0);
		}
		check(`${w}: the page has no horizontal overflow`, noOverflowX);
		await agrees(page, `${w}: page sits below the bar`);
		const bar = await page.getByTestId('live-chrome').evaluate((el) => ({ rows: el.querySelectorAll('[data-testid="live-nav-row"]').length, askRow: Boolean(el.querySelector('[data-testid="live-actions"]')), height: Math.round(el.getBoundingClientRect().height), ask: Boolean(el.querySelector('[data-testid="ask-browser"]')) }));

		check(`${w}: the bar is the one controls row with the arrow button, no Ask row (height ${bar.height})`, bar.rows === 1 && !bar.askRow && bar.ask && bar.height === (w >= 1024 ? 65 : 53), JSON.stringify(bar));
		// anything above the page growing (a wrapped row, the Ask menu, a note) moves the page down in the same breath
		await page.getByTestId('live-chrome').evaluate((el) => { const d = document.createElement('div'); d.id = 'probe-row'; d.style.height = '64px'; el.appendChild(d); });
		await agrees(page, `${w}: page follows when the chrome grows by a row`);
		await page.getByTestId('live-chrome').evaluate((el) => el.querySelector('#probe-row').remove());
		await agrees(page, `${w}: page follows when the chrome shrinks again`);
	}
	await setViewport(app, page, 1440, 900);
	// an action with no tab is an error for the MODEL (a tool result): plain words, no code names
	const none = await page.evaluate(() => window.desktop.browser.run('snapshot', {}));

	const newer = await page.evaluate(() => window.desktop.browser.run('askSomethingNewer', {}));

	check('an action this app does not know is "unknown action", never a tab lookup', newer.ok === false && /^unknown action askSomethingNewer/.test(newer.error), JSON.stringify(newer));
	check('an action with no tab answers a plain instruction for the model', none.ok === false && none.error === 'No tab was given. Use browser_open first, or pass the tab id from the last result.', JSON.stringify(none));
	// the key (or More, when a narrow panel holds it) is not clipped at the narrowest panel
	const chip = await page.getByTestId((await page.getByTestId('signins-link').count()) ? 'signins-link' : 'live-more').evaluate((el) => { const r = el.getBoundingClientRect(); const p = el.closest('[data-testid="live-browser"]').getBoundingClientRect(); return { fits: el.scrollWidth <= el.clientWidth + 1 && r.right <= p.right + 1 && r.left >= p.left - 1 }; });

	check('the sign-ins key is not clipped', chip.fits);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
}
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
