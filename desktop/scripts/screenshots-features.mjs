// The pictures of the features added after the first README set (see screenshots.mjs, which calls this): the whiteboard (Board tab),
// the Files folder browser with Show in Finder, the floating Ask / Pick toolbar over the side-panel browser, Settings > Tools >
// "This is my own Mac", and the "Use your signed-in browser?" card. Everything here is INVENTED demo content in the throwaway
// store and temp profile screenshots.mjs makes. Each function throws, naming its picture, when an element is missing.
import { ensurePanel, openView, showBrowser } from '../test/helpers/panel.mjs';
import { inApp, setViewport } from '../test/helpers/window.mjs';
import fs from 'node:fs';
import path from 'node:path';

/** One labelled box of the demo board: a rectangle with its words inside (Excalidraw "containerId" text), at x, y. */
const box = (id, x, y, text, fill, w = 190) => {
	const base = { angle: 0, strokeColor: '#1e1e1e', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, version: 1, versionNonce: 1, isDeleted: false, updated: 1, link: null, locked: false };
	return [
		{ ...base, id, type: 'rectangle', x, y, width: w, height: 80, backgroundColor: fill, roundness: { type: 3 }, seed: x + y, boundElements: [{ id: `${id}t`, type: 'text' }] },
		{ ...base, id: `${id}t`, type: 'text', x: x + 20, y: y + 28, width: w - 40, height: 25, backgroundColor: 'transparent', roundness: null, seed: x + y + 1, boundElements: [], containerId: id, text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', autoResize: true, lineHeight: 1.25 }
	];
};
const arrow = (id, from, to, x, y, len) => ({
	id, type: 'arrow', x, y, width: len, height: 0, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: { type: 2 }, seed: x + 7,
	version: 1, versionNonce: 1, isDeleted: false, boundElements: [], updated: 1, link: null, locked: false, points: [[0, 0], [len, 0]], startBinding: { elementId: from, focus: 0, gap: 4 }, endBinding: { elementId: to, focus: 0, gap: 4 }, startArrowhead: null, endArrowhead: 'arrow'
});
const down = (id, from, to, x, y, len) => ({ ...arrow(id, from, to, x, y, 0), width: 0, height: len, points: [[0, 0], [0, len]] });
/** The demo board: four steps of an invented Lisbon trip, one under the other, joined by arrows, and a budget box beside the third. Placed to fit a narrow side panel (about 400 px wide) below the board's own tool row. */
export const demoBoard = () => {
	const names = ['Book flights', 'Pick a hotel', 'Plan the days', 'Pack and go'];
	const fills = ['#a5d8ff', '#b2f2bb', '#ffec99', '#ffc9c9'];
	const X = 30;
	const Y = 100;
	const elements = names.flatMap((name, i) => box(`step${i}`, X, Y + i * 130, name, fills[i], 170));
	for (let i = 0; i < 3; i++) elements.push(down(`arrow${i}`, `step${i}`, `step${i + 1}`, X + 85, Y + i * 130 + 80 + 4, 50 - 8));
	elements.push(...box('extra', X + 220, Y + 260, 'Budget', '#d0bfff', 150));
	return JSON.stringify({ type: 'excalidraw', version: 2, source: 'margin', elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} });
};

/** closes every tab of the side panel (the drawing and the files stay), so the next picture starts from a clean strip */
const closeTabs = async (page) => {
	for (let n = 0; n < 6 && (await page.getByTestId('side-tab-close').count()); n++) { await page.getByTestId('side-tab-close').first().click(); await page.waitForTimeout(300); }
};

const closePanel = async (page) => {
	const close = page.getByRole('button', { name: 'Close the side panel' });
	if (await close.count()) { await close.first().click(); await page.waitForTimeout(600); }
};

/** The whiteboard: the Board tab of a chat, with a saved drawing. */
export async function boardShot(ctx, theme) {
	const { page, go, need, shot, q } = ctx;
	await go(`#/chat/${ctx.boardChat}`, theme);
	await need('board', 'side-panel-toggle');
	await ensurePanel(page);
	await q('panel-new').click();
	await q('panel-new-board').click();
	await page.waitForSelector('[data-testid=board][data-phase=ready] .excalidraw', { timeout: 40000 }).catch(() => { throw new Error('board: the drawing never opened'); });
	const shapes = Number(await q('board').getAttribute('data-shapes'));
	if (shapes < 8) throw new Error(`board: expected the demo drawing (8+ shapes), the board shows ${shapes}`);
	await page.waitForTimeout(1200);
	await shot('board', theme);
	await closeTabs(page);
	await closePanel(page);
}

/** Files: the folder browser inside a chat's folder, with the Show in Finder button of a row showing. */
export async function filesShot(ctx, theme) {
	const { page, go, need, shot, q } = ctx;
	await go(`#/chat/${ctx.filesChat}`, theme);
	await need('files', 'side-panel-toggle');
	await openView(page, 'files');
	await need('files', 'files-view-folders');
	if ((await q('files-view-folders').getAttribute('aria-pressed')) !== 'true') await q('files-view-folders').click();
	await page.locator('[data-testid=side-file][data-rel="work/lisbon-itinerary.md"]').waitFor({ timeout: 20000 }).catch(() => { throw new Error('files: the demo files never listed'); });
	await page.locator('[data-testid=side-file][data-rel="work/trip-budget.csv"]').hover(); // the folder icon of a row shows on hover
	await page.waitForTimeout(500);
	const reveal = page.locator('[data-testid=side-file][data-rel="work/trip-budget.csv"] [data-testid=reveal-button], [data-testid=reveal-button][data-open$="trip-budget.csv"]');
	if (!(await reveal.count())) throw new Error('files: the Show in Finder button is not drawn');
	await shot('files', theme);
	await closeTabs(page);
	await closePanel(page);
}

/** Settings > Tools > This is my own Mac. */
export async function ownMacShot(ctx, theme) {
	const { page, go, need, shot, q } = ctx;
	await go('#/settings?section=tools', theme);
	await need('own-mac', 'own-mac', 30000);
	if ((await page.locator('[data-testid=own-mac] button[role=checkbox]').count()) !== 7) throw new Error('own-mac: expected seven switches');
	await shot('own-mac', theme, 'own-mac');
}

/** The floating toolbar over the live page: a native view the page screenshot cannot see, so its own picture is laid over the panel. */
export async function toolbarOverlay(ctx) {
	const { page, app } = ctx;
	const found = await inApp(app, `const v = webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes('ask-overlay.html') && c.getURL().includes('kind=toolbar'));
		if (!v) return null;
		const view = main.contentView.children.find((c) => c.webContents === v);
		const img = await v.capturePage();
		return { url: img.toDataURL(), bounds: view.getBounds(), zoom: main.webContents.getZoomFactor() };`);
	if (!found) throw new Error('toolbar: the floating Ask toolbar is not on screen');
	await page.evaluate(([src, b, z]) => {
		const img = document.createElement('img');
		img.src = src;
		Object.assign(img.style, { position: 'fixed', left: b.x / z + 'px', top: b.y / z + 'px', width: b.width / z + 'px', height: b.height / z + 'px', zIndex: 100000 });
		document.body.append(img);
		return img.decode();
	}, [found.url, found.bounds, found.zoom]);
}


const livePage = `const c = webContents.getAllWebContents().find((x) => /example\\.com/.test(x.getURL())); if (!c) return null;`;

/**
 * The floating Ask / Pick toolbar: Ask opens it over the side-panel browser, Pick is on, and a heading of the page is under the pointer (the layer outlines it).
 * Both the live page and the toolbar are native views the page screenshot cannot see, so their own pictures are laid over the panel (as screenshots.mjs does for the page).
 */
export async function toolbarShot(ctx, theme, panel) {
	const { page, app, wait, shot } = ctx;
	// the docked page and the toolbar follow the REAL window size (the page's own size must match it, or the app takes the page's place as out of date and hides both)
	await setViewport(app, page, 1440, 900, 2500);
	// the earlier picture of the page lies over the panel: take it off while the real page answers (it is put back below)
	await page.evaluate(() => { for (const i of document.querySelectorAll('img')) if (i.style.zIndex === '99999') i.remove(); });
	await panel.getByTestId('ask-browser').click();
	const state = () => page.evaluate(() => window.desktop.browser.run('overlayState'));
	if (!(await wait(async () => (await state()).regions?.some((r) => r.id === 'toolbar' && r.visible && r.size), 15000))) throw new Error(`toolbar: the floating toolbar never opened ${JSON.stringify(await state()).slice(0, 400)} ${JSON.stringify(await inApp(app, 'return webContents.getAllWebContents().map((c) => c.getURL().slice(0, 80));'))}`);
	await page.waitForTimeout(800);
	// the pointer over a block of the page (a third of the way down, in the middle): the pick layer outlines the block under it
	const moved = await inApp(app, `${livePage} try { const at = await c.executeJavaScript('({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.42) })');
		c.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y }); c.sendInputEvent({ type: 'mouseMove', x: at.x + 2, y: at.y + 1 }); return 'ok'; } catch (error) { return String(error); }`);
	if (moved !== 'ok') throw new Error(`toolbar: the pointer could not be put on the page: ${moved}`);
	await page.waitForTimeout(700);
	const fresh = await inApp(app, `${livePage} return (await c.capturePage()).toDataURL();`);
	if (!fresh) throw new Error('toolbar: no docked page to capture');
	const area = await panel.getByTestId('live-area').boundingBox();
	await page.evaluate(async ([src, a]) => { const img = document.createElement('img'); img.src = src; Object.assign(img.style, { position: 'fixed', left: a.x + 'px', top: a.y + 'px', width: a.width + 'px', height: a.height + 'px', zIndex: 99999, objectFit: 'fill' }); document.body.append(img); await img.decode(); }, [fresh, area]);
	await toolbarOverlay(ctx);
	await shot('ask-toolbar', theme, 'side-panel');
	// put things back for the next picture: close the toolbar
	await inApp(app, `const v = webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes('ask-overlay.html') && c.getURL().includes('kind=toolbar')); if (v) await v.executeJavaScript('document.querySelector("[data-testid=ov-close]")?.click()'); return true;`);
	await page.waitForTimeout(500);
}

/** The "Use your signed-in browser?" card: the model asks to open a page in the person's own browser. */
export async function signedInCardShot(ctx, theme, scripted) {
	const { page, go, need, shot, q, STORE, UI } = ctx;
	const token = (await (await fetch(`${STORE}/api/ui-token`, { headers: { origin: UI, 'sec-fetch-site': 'same-site' } })).json()).token;
	await fetch(`${STORE}/api/connectors/signed_in_browser/permissions`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ groups: { reads: 'allow', changes: 'allow' }, everything: false }) });
	await go('#/', theme);
	const box = page.getByRole('textbox', { name: 'Type a message...' });
	await box.waitFor({ timeout: 30000 });
	scripted.plan.push({ name: 'browser_open', args: { url: 'https://www.example.org/orders', where: 'app' } });
	await box.click();
	await box.fill('Open the orders page for me.');
	await page.keyboard.press('Enter');
	await need('signed-in card', 'signedin-use-card', 40000);
	await page.waitForTimeout(800);
	await shot('signed-in-card', theme);
}

export { closePanel, showBrowser };
export const writeDemoFiles = (folder) => {
	const files = {
		'work/lisbon-itinerary.md': '# Lisbon, 4 days\n\n- Day 1: Alfama walk, tram 28\n- Day 2: Belem tower and pasteis\n- Day 3: Sintra day trip\n- Day 4: LX Factory, flight home\n',
		'work/trip-budget.csv': 'item,cost\nFlights,420\nHotel (3 nights),360\nFood,180\nTransport,60\n',
		'work/packing-list.md': '# Packing list\n\n- [x] Passport\n- [ ] Light jacket\n',
		'work/maps/alfama-walk.md': '# Alfama walk\n\nStart at the cathedral and walk uphill.\n'
	};
	for (const [rel, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
		fs.writeFileSync(path.join(folder, rel), text);
	}
};
