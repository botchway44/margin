// The whiteboard in a chat, slice 1 (docs/plans/chat-whiteboard.md, C-399): the Board tab with Excalidraw, in the REAL Electron app on a THROWAWAY stack
// (helpers/stack-scripted-sandbox.mjs: its own store, data folder and ports; never :8123 / :8124 / ~/.margin). Build the chat page first (cd ui/apps/chat && npm run build).
// Asserts STATE (the strip's `data-tabs` / `data-active`, the board's `data-shapes` and `data-save`, the files in the chat's folder, every request the page makes), never page text.
// At 1440, 1024 and 768 the whole flow runs; at 390 (a phone has no side panel) only: no panel, no `/board` offered, no horizontal overflow.
//   - open the Board from the + menu and with `/board`: one board tab in the strip, closable, a second open focuses the same one; the keyboard focus is in the drawing;
//   - draw a rectangle, an arrow from the rectangle to open canvas (it binds to the rectangle) and a text; wait for the autosave; the file `board.excalidraw` holds them;
//   - NO NETWORK: while the board opens, draws, saves, exports and reopens, every request the page makes is to the app itself (a failing route on anything else; a positive control proves the guard sees an outside request);
//   - export PNG, SVG and JSON from the board's menu: each is a file in the chat's folder with the right bytes (the JSON holds the drawn things);
//   - reload: the board tab and its drawing come back; close the tab (the file stays) and open it again: the drawing is back; Escape (nothing to cancel) returns the focus to the strip;
//   - a second chat has its own, empty board; drawing there never touches the first chat's file;
//   - after a RELAUNCH of the app (1440): the board tab and the drawing come back;
//   - a save of the first chat still on its way when the chat changes lands in the FIRST chat's file, never in the one now on screen;
//   - a hostile board (an iframe with script in its HTML, an embedded page), opened from the file and pasted: dropped, no iframe in the page, no script ran;
//   - Chinese text (its font is not shipped; the library asks esm.sh): every request is refused by the desktop app itself;
//   - no horizontal overflow, 44 px targets on the strip and the board's own toolbar under 1024 px.
// Run: node desktop/test/whiteboard.mjs   (WHITEBOARD_ONLY=1440 limits the widths; WHITEBOARD_SHOTS=dir keeps screenshots; WHITEBOARD_NO_RELAUNCH=1 skips the relaunch)
import { electron } from './helpers/launch.mjs';
import { activeTab, openTabs, openView } from './helpers/panel.mjs';
import { fetchPageToken } from './helpers/page-token.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-scripted-sandbox.mjs';
import { setViewport } from './helpers/window.mjs';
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
const SHOTS = process.env.WHITEBOARD_SHOTS || os.tmpdir();
const ONLY = process.env.WHITEBOARD_ONLY?.split(',');

async function seed(label) {
	const conv = id();
	const root = { id: id(), convId: conv, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 6000 };
	const user = { id: id(), convId: conv, role: 'user', type: 'text', content: `hello ${label}`, extra: [], parent: root.id, children: [], timestamp: Date.now() - 5000 };

	root.children.push(user.id);
	await post('/api/conversations/put', { docs: [{ id: conv, name: `zz-whiteboard-${label}`, lastModified: Date.now(), currNode: user.id }] });
	await post('/api/messages/put', { docs: [root, user] });

	return conv;
}

const until = async (fn, ms = 10000) => {
	const end = Date.now() + ms;

	while (Date.now() < end) {
		if (await fn()) return true;

		await new Promise((r) => setTimeout(r, 150));
	}

	return false;
};

/** the saved board of a chat, as the store reads it back: its drawn things, or null when there is no file */
async function saved(conv) {
	const body = await (await fetch(`${STORE}/api/chats/${conv}/board`)).json();

	return body.exists ? JSON.parse(body.text).elements.filter((e) => e !== null && !e.isDeleted) : null;
}

/** a file in a chat's folders (the board's own file, an export): found by name under the data folder, in the chat's own folder */
function fileOf(conv, name) {
	const hits = [];
	const walk = (folder) => {
		for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
			const full = path.join(folder, entry.name);

			if (entry.isDirectory()) walk(full);
			else if ((name instanceof RegExp ? name.test(entry.name) : entry.name === name) && full.split(path.sep).includes(conv)) hits.push(full);
		}
	};

	walk(DATA);

	return hits[0] ?? null;
}

/** a local server a hostile board's script would call: the number of times it was reached */
let probed = 0;
const probe = http.createServer((req, res) => { probed++; res.writeHead(204).end(); });

await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const PROBE = `http://127.0.0.1:${probe.address().port}/pwned`;
const element = (id, type, extra = {}) => ({ angle: 0, backgroundColor: 'transparent', boundElements: null, fillStyle: 'solid', frameId: null, groupIds: [], height: 120, id, index: id.slice(0, 2) === 'ok' ? 'a0' : id === 'frame' ? 'a1' : 'a2', isDeleted: false, link: null, locked: false, opacity: 100, roughness: 1, roundness: null, seed: 7, strokeColor: '#1e1e1e', strokeStyle: 'solid', strokeWidth: 2, type, updated: 1, version: 1, versionNonce: 9, width: 220, x: 40, y: 60 + (id === 'frame' ? 160 : id === 'embed' ? 320 : 0), ...extra });
/** the elements a hostile board carries: an iframe with script in its HTML, an embedded page, and one honest rectangle */
const hostileElements = () => [
	element('ok-rect', 'rectangle'),
	element('frame', 'iframe', { customData: { generationData: { html: `<script>new Image().src = '${PROBE}?from=iframe';</script>`, status: 'done' } } }),
	element('embed', 'embeddable', { link: `${PROBE}?from=embed` })
];

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'] });
let app = await launch();

/** every request the page made to anything but the app itself (its own origin, the store, data: and blob: pictures) */
const outside = [];
const isLocal = (url) => /^(data|blob|devtools|file|about|chrome-extension):/.test(url) || /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(url);

async function guardNetwork(page) {
	await page.context().route('**/*', (route) => {
		const url = route.request().url();

		if (isLocal(url)) return route.continue();

		outside.push(url);

		return route.abort('blockedbyclient');
	});
}

try {
	let page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);
	await guardNetwork(page);

	const panel = () => page.getByTestId('side-panel');
	const board = () => page.getByTestId('board');
	const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	const go = async (hash, reload = false) => {
		await page.evaluate(([h, r]) => { location.hash = h; if (r) location.reload(); }, [hash, reload]);
		await page.waitForTimeout(reload ? 3500 : 1000);
	};
	const shapes = async () => Number((await board().getAttribute('data-shapes')) ?? -1);
	const ready = () => board().waitFor({ timeout: 20000 }).then(() => page.waitForSelector('[data-testid=board][data-phase=ready] .excalidraw', { timeout: 30000 }));
	const canvas = () => page.locator('[data-testid=board-canvas] canvas.interactive');
	const strip = () => page.getByTestId('side-strip');
	/** closes the board tab with its x: in the row of tabs from 1024 px, in the tab list below it */
	async function closeTab() {
		if (await page.getByTestId('side-tabs').count()) return page.getByTestId('side-tab-close').click();

		await page.getByTestId('side-tabs-button').click();
		await page.getByTestId('side-tabs-menu').waitFor({ timeout: 5000 });
		await page.getByTestId('side-tabs-menu').getByRole('button', { name: /^Close / }).first().click();
		if (await page.getByTestId('side-tabs-menu').count()) await page.getByTestId('side-tabs-button').click();
	}

	async function drag(from, to, steps = 8) {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps });
		await page.mouse.up();
	}

	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]].filter(([w]) => !ONLY || ONLY.includes(String(w)))) {
		const wide = width >= 1024;
		const label = String(width);
		const a = await seed(`a${label}`);
		const b = await seed(`b${label}`);

		await setViewport(app, page, width, height, 600);
		await go(`#/chat/${a}`, true);

		if (width <= 430) {
			check(`${label}: a phone offers no side panel, so no board`, (await panel().count()) === 0 && (await strip().count()) === 0);
			check(`${label}: no horizontal overflow (${await overflow()}px)`, (await overflow()) <= 0);
			await page.screenshot({ path: path.join(SHOTS, `whiteboard-${width}.png`) });
			continue;
		}

		// ---- open from the +
		await page.getByTestId('side-panel-toggle').click();
		await panel().waitFor({ timeout: 10000 });
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-menu').waitFor({ timeout: 5000 });
		const rows = await page.getByTestId('panel-new-menu').locator('[role=menuitem]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

		check(`${label}: the + lists Browser tab, Board and File... (${rows.join(', ')})`, JSON.stringify(rows) === JSON.stringify(['panel-new-browser', 'panel-new-board', 'panel-new-file']));
		await page.getByTestId('panel-new-board').click();
		await ready();
		check(`${label}: Board from the + is one tab and the one on show (${(await openTabs(page)).join(',')})`, JSON.stringify(await openTabs(page)) === JSON.stringify(['board']) && (await activeTab(page)) === 'board');
		check(`${label}: the board is empty to begin with (${await shapes()} shapes) and nothing is saved yet`, (await shapes()) === 0 && (await saved(a)) === null);
		check(`${label}: the keyboard focus is in the drawing`, await until(() => page.evaluate(() => document.activeElement?.closest('[data-testid=board-canvas]') !== null)));

		// opening Board again focuses the same tab
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-board').click();
		await page.waitForTimeout(500);
		check(`${label}: opening Board again selects the one board (${(await openTabs(page)).join(',')})`, JSON.stringify(await openTabs(page)) === JSON.stringify(['board']));
		await page.screenshot({ path: path.join(SHOTS, `whiteboard-${width}-empty.png`) });

		// ---- draw: a rectangle, an arrow out of it, a text (the tool keys of the drawing itself: r, a, t)
		const box = await canvas().boundingBox();
		const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });

		await canvas().click({ position: { x: box.width * 0.5, y: box.height * 0.9 } }); // focus the drawing, nothing drawn
		await page.keyboard.press('r');
		await drag(at(0.15, 0.15), at(0.35, 0.35));
		check(`${label}: a rectangle was drawn (${await shapes()} shape)`, await until(async () => (await shapes()) === 1));
		await page.keyboard.press('r');
		await drag(at(0.6, 0.5), at(0.85, 0.7));
		check(`${label}: a second rectangle was drawn (${await shapes()} shapes)`, await until(async () => (await shapes()) === 2));
		await page.keyboard.press('a');
		await drag(at(0.35, 0.25), at(0.6, 0.6)); // from the edge of the first rectangle to the edge of the second: both ends bind
		check(`${label}: an arrow was drawn (${await shapes()} shapes)`, await until(async () => (await shapes()) === 3));
		await page.keyboard.press('t');
		await page.mouse.click(at(0.2, 0.75).x, at(0.2, 0.75).y);
		await page.keyboard.type('API');
		await page.keyboard.press('Escape');
		check(`${label}: a text was written (${await shapes()} shapes)`, await until(async () => (await shapes()) >= 4));
		await page.screenshot({ path: path.join(SHOTS, `whiteboard-${width}-drawn.png`) });

		// ---- autosave
		check(`${label}: it saves by itself: the file holds the rectangle, the arrow and the text`, await until(async () => { const els = await saved(a); return els !== null && ['rectangle', 'arrow', 'text'].every((t) => els.some((e) => e.type === t)); }, 8000));
		const els = (await saved(a)) ?? [];
		const arrow = els.find((e) => e.type === 'arrow');
		const rects = els.filter((e) => e.type === 'rectangle').map((e) => e.id);

		check(`${label}: the arrow is bound to both rectangles (it follows them when they move)`, Boolean(arrow?.startBinding && arrow.endBinding && rects.includes(arrow.startBinding.elementId) && rects.includes(arrow.endBinding.elementId) && arrow.startBinding.elementId !== arrow.endBinding.elementId));
		check(`${label}: the board's own file sits in the chat's folder, and the page reports it saved`, fileOf(a, 'board.excalidraw') !== null && (await board().getAttribute('data-save')) === 'saved');
		check(`${label}: no horizontal overflow with the board open (${await overflow()}px)`, (await overflow()) <= 0);

		// ---- export PNG, SVG, JSON from the board's own menu
		for (const [kind, test] of [['png', (buf) => buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))], ['svg', (buf) => buf.toString('utf8', 0, 400).includes('<svg')], ['json', (buf) => { const j = JSON.parse(buf.toString('utf8')); return j.type === 'excalidraw' && ['rectangle', 'arrow', 'text'].every((t) => j.elements.some((e) => e.type === t)); }]]) {
			await page.getByTestId('main-menu-trigger').click();
			await page.getByTestId(`board-export-${kind}`).click();
			check(`${label}: export ${kind.toUpperCase()} is a new file (board-<date>-<time>.${kind}) in the chat's folder with the right content`, await until(() => { const f = fileOf(a, new RegExp(`^board-\\d{8}-\\d{6}(-\\d+)?\\.${kind}$`)); return f !== null && test(fs.readFileSync(f)); }, 15000));
		}

		// ---- no network so far
		check(`${label}: the board made no request outside the app (${outside.length}${outside.length ? `: ${outside.slice(0, 3).join(' ')}` : ''})`, outside.length === 0);

		// ---- Escape with nothing to cancel returns the focus to the strip
		const cb = await canvas().boundingBox();
		await page.mouse.click(cb.x + cb.width * 0.95, cb.y + cb.height * 0.5); // an empty spot of the drawing: nothing selected, the focus in it
		await page.keyboard.press('Escape');
		check(`${label}: Escape with nothing left to cancel returns the focus to the strip`, await until(() => page.evaluate(() => document.activeElement?.closest('[data-testid=side-strip]') !== null)));

		// ---- reload: the tab and the drawing come back
		let before = await shapes();

		await go(`#/chat/${a}`, true);
		await ready();
		check(`${label}: after a reload the board tab and its drawing are back (${await shapes()} of ${before} shapes)`, (await openTabs(page)).join() === 'board' && (await shapes()) === before && before >= 4);
		check(`${label}: opening the restored board did not take the keyboard from the page (focus not in the drawing: ${await page.evaluate(() => document.activeElement?.tagName)})`, await page.evaluate(() => document.activeElement?.closest('[data-testid=board-canvas]') === null));

		// ---- close and reopen: the file stays, the drawing comes back
		await closeTab();
		check(`${label}: closing the board tab leaves the empty state and keeps the file`, (await openTabs(page)).length === 0 && fileOf(a, 'board.excalidraw') !== null);
		await page.getByTestId('panel-empty-board').click();
		await ready();
		check(`${label}: opened again from the empty state the drawing is back (${await shapes()} shapes)`, (await shapes()) === before);

		// ---- /board in the message box
		await closeTab();
		const composer = page.locator('textarea, [contenteditable="true"]').first();

		await composer.click();
		await page.keyboard.type('/board');
		await page.keyboard.press('Enter');
		await ready();
		check(`${label}: /board opens the board as a tab (${(await openTabs(page)).join(',')})`, (await openTabs(page)).join() === 'board' && (await shapes()) === before);

		// ---- a second chat has its own board
		await go(`#/chat/${b}`);
		check(`${label}: another chat starts clean: no panel`, (await panel().count()) === 0);
		await page.getByTestId('side-panel-toggle').click();
		await panel().waitFor({ timeout: 10000 });
		await page.getByTestId('panel-empty-board').click();
		await ready();
		check(`${label}: the other chat's board is empty (${await shapes()} shapes) and its file is not the first chat's`, (await shapes()) === 0 && (await saved(b)) === null);
		await canvas().click({ position: { x: 10, y: 10 } });
		await page.keyboard.press('r');
		const box2 = await canvas().boundingBox();

		await drag({ x: box2.x + 60, y: box2.y + 100 }, { x: box2.x + 160, y: box2.y + 170 });
		check(`${label}: the other chat's board saved its own rectangle`, await until(async () => (await saved(b))?.length === 1, 8000));
		check(`${label}: the first chat's file is unchanged (${(await saved(a))?.length} things)`, (await saved(a))?.length === before);
		await go(`#/chat/${a}`);
		await ready();
		check(`${label}: back in the first chat its board is its own (${await shapes()} shapes)`, (await shapes()) === before);

		// ---- a save still on its way when the chat changes is written to the chat it came from (never to the chat now on screen)
		const putsHeld = { n: 0 };
		let release = () => undefined;
		const gate = new Promise((r) => { release = r; });
		const boxA = await canvas().boundingBox();

		await page.route(`**/api/chats/${a}/board`, async (route) => {
			if (route.request().method() !== 'PUT') return route.continue();

			putsHeld.n++;
			await gate;
			await route.continue();
		});
		await page.waitForTimeout(800);
		await canvas().click({ position: { x: boxA.width * 0.9, y: boxA.height * 0.9 } });
		await page.keyboard.press('r');
		await drag({ x: boxA.x + boxA.width * 0.7, y: boxA.y + boxA.height * 0.85 }, { x: boxA.x + boxA.width * 0.8, y: boxA.y + boxA.height * 0.95 });
		await until(async () => (await shapes()) === before + 1, 5000);
		check(`${label}: a save of the first chat is held on its way`, await until(() => putsHeld.n >= 1, 8000));
		await page.keyboard.press('r');
		await drag({ x: boxA.x + boxA.width * 0.45, y: boxA.y + boxA.height * 0.85 }, { x: boxA.x + boxA.width * 0.55, y: boxA.y + boxA.height * 0.95 });
		await until(async () => (await shapes()) === before + 2, 5000);
		await go(`#/chat/${b}`);
		release();
		check(`${label}: after the switch the held save and the one behind it both landed in the FIRST chat's file (${(await saved(a))?.length} things, ${before + 2} expected)`, await until(async () => (await saved(a))?.length === before + 2, 10000));
		check(`${label}: the second chat's file was not touched by them (${(await saved(b))?.length} thing)`, (await saved(b))?.length === 1);
		await page.unroute(`**/api/chats/${a}/board`);
		before += 2;

		// ---- the exports show in the chat's Files view
		await go(`#/chat/${a}`);
		await openView(page, 'files');
		await page.getByTestId('side-files').waitFor({ timeout: 10000 });
		const fileNames = () => page.getByTestId('side-file').evaluateAll((els) => els.map((e) => e.querySelector('span span')?.textContent?.trim() ?? ''));

		check(`${label}: the PNG, SVG and JSON exports of this chat are rows of its Files view`, await until(async () => { const names = await fileNames(); return ['png', 'svg', 'json'].every((k) => names.some((n) => new RegExp(`^board-\\d{8}-\\d{6}(-\\d+)?\\.${k}$`).test(n))); }, 20000));
		await page.getByTestId('panel-new').click();
		await page.getByTestId('panel-new-board').click();
		await ready();

		// ---- a hostile board file: an iframe with script, an embedded page; and the same arriving by paste
		const h = await seed(`h${label}`);
		const token = await fetchPageToken(STORE, UI);
		const put = await fetch(`${STORE}/api/chats/${h}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: JSON.stringify({ appState: {}, elements: hostileElements(), files: {}, source: 'x', type: 'excalidraw', version: 2 }) });

		check(`${label}: the hostile board file was accepted by the store (it is valid JSON of the right shape: ${put.status})`, put.status === 200);
		probed = 0;
		await go(`#/chat/${h}`);
		await page.getByTestId('side-panel-toggle').click();
		await panel().waitFor({ timeout: 10000 });
		await page.getByTestId('panel-empty-board').click();
		await ready();
		await page.waitForTimeout(2000);
		check(`${label}: the hostile board opens with only its honest rectangle (${await shapes()} shape) and no iframe in the page`, (await shapes()) === 1 && (await page.locator('[data-testid=board-canvas] iframe').count()) === 0);
		check(`${label}: no script of the hostile board ran (the probe was reached ${probed} times)`, probed === 0);
		await page.evaluate((elements) => {
			const data = new DataTransfer();

			data.setData('text/plain', JSON.stringify({ type: 'excalidraw/clipboard', elements, files: {} }));
			document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
		}, hostileElements());
		await page.waitForTimeout(2000);
		check(`${label}: pasting the hostile elements adds nothing: no iframe, ${await shapes()} shape, probe reached ${probed} times`, (await page.locator('[data-testid=board-canvas] iframe').count()) === 0 && (await shapes()) <= 2 && probed === 0);

		// ---- a board file the store accepts but the drawing cannot open: the first save keeps a copy of it
		const k = await seed(`k${label}`);
		const unreadable = JSON.stringify({ appState: {}, elements: [null], files: {}, source: 'x', type: 'excalidraw', version: 2 });
		const putK = await fetch(`${STORE}/api/chats/${k}/board`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-margin-ui': token }, body: unreadable });

		check(`${label}: a board the store accepts but the drawing cannot open is in place (${putK.status})`, putK.status === 200);
		await go(`#/chat/${k}`);
		await page.getByTestId('side-panel-toggle').click();
		await panel().waitFor({ timeout: 10000 });
		await page.getByTestId('panel-empty-board').click();
		await ready();
		await page.waitForTimeout(800);
		const boxK = await canvas().boundingBox();

		await canvas().click({ position: { x: boxK.width * 0.9, y: boxK.height * 0.9 } });
		await page.keyboard.press('r');
		await drag({ x: boxK.x + 80, y: boxK.y + 160 }, { x: boxK.x + 200, y: boxK.y + 240 });
		check(`${label}: after the first stroke the new board is saved (${(await saved(k))?.length} thing) and the old file is kept as board.excalidraw.bad`, await until(async () => { const bad = fileOf(k, 'board.excalidraw.bad'); return (await saved(k))?.length === 1 && bad !== null && fs.readFileSync(bad, 'utf8') === unreadable; }, 10000));

		// ---- Chinese text: its font is not shipped, so the library asks esm.sh; the desktop app must refuse that, not just the test (no route installed for this part)
		await page.context().unroute('**/*');
		const asked = [];
		const refused = [];
		const onRequest = (req) => { if (req.url().includes('esm.sh')) asked.push(req.url()); };
		const onFailed = (req) => { if (req.url().includes('esm.sh') && /ERR_PROXY_CONNECTION_FAILED/.test(req.failure()?.errorText ?? '')) refused.push(req.url()); };

		page.on('request', onRequest);
		page.on('requestfailed', onFailed);
		await canvas().click({ position: { x: 20, y: 400 } });
		await page.keyboard.press('t');
		const boxH = await canvas().boundingBox();

		await page.mouse.click(boxH.x + boxH.width * 0.5, boxH.y + boxH.height * 0.8);
		await page.keyboard.type('你好 世界');
		await page.keyboard.press('Escape');
		await page.waitForTimeout(3000);
		page.off('request', onRequest);
		page.off('requestfailed', onFailed);
		await guardNetwork(page);
		check(`${label}: Chinese text asks for its font at esm.sh (${asked.length} requests) and the app refuses every one itself (the proxy that is not there) (${refused.length} refused)`, asked.length > 0 && refused.length === asked.length);
		check(`${label}: and the board still works after it (${await shapes()} shapes)`, (await shapes()) >= 2);

		// ---- a relaunch of the whole app (once)
		if (width === 1440 && !process.env.WHITEBOARD_NO_RELAUNCH) {
			await app.close();
			app = await launch();
			page = await app.firstWindow();
			await page.waitForURL(UI_RE, { timeout: 60000 });
			await page.waitForTimeout(3000);
			await guardNetwork(page);
			await setViewport(app, page, width, height, 600);
			await go(`#/chat/${a}`, true);
			await ready();
			check(`${label}: after a relaunch the board tab and the drawing are back (${(await openTabs(page)).join(',')}, ${await shapes()} shapes)`, (await openTabs(page)).join() === 'board,files' && (await activeTab(page)) === 'board' && (await shapes()) === before);
		}

		// ---- touch widths: 44 px targets
		if (!wide) {
			const small = await page.evaluate(() => [...document.querySelectorAll('[data-testid=board-canvas] button, [data-testid=board-canvas] label')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 43.5); }).map((el) => `${el.className.toString().slice(0, 40)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`));

			const fits = await page.evaluate(() => { const bar = document.querySelector('[data-testid=board-canvas] .App-toolbar'); const area = document.querySelector('[data-testid=board-canvas]').getBoundingClientRect(); const r = bar.getBoundingClientRect(); return r.left >= area.left - 1 && r.right <= area.right + 1; });

			check(`${label}: the tool row stays inside the panel (it scrolls sideways when the tools do not fit)`, fits);
			check(`${label}: every button in the board is at least 44 px${small.length ? ` (${small.slice(0, 5).join(' | ')})` : ''}`, small.length === 0);
		}

		check(`${label}: no horizontal overflow at the end (${await overflow()}px)`, (await overflow()) <= 0);
		await page.getByTestId('side-panel-close').click();
	}

	// ---- the guard itself: a positive control (an outside request is seen and refused)
	const before = outside.length;

	await page.evaluate(() => fetch('https://example.invalid/outside-probe').catch(() => 'blocked'));
	check('the no-network guard sees and refuses an outside request (positive control)', outside.length === before + 1 && outside.at(-1).includes('example.invalid'));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	fs.rmSync(profile, { recursive: true, force: true });
}

const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
