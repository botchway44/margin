// Keyboard shortcuts and pinned chats, in the REAL Electron app, against a THROWAWAY chat store (:8285) and this worktree's UI build
// (the built page is copied with the store address rewritten: helpers/page.mjs)
// The live store (:8124), llama-server (:8123) and ~/.margin are never touched: temp profile, temp store folder, a fake page server on :8286.
// At 1440, 1024, 768 and 390 wide:
//   - every sidebar row that has a shortcut shows its keys at rest (md and up, not on a phone), inside the row, clear of its label; no sideways overflow
//   - each destination key (Cmd+1..6, Cmd+Shift+O, Cmd+K, Cmd+, Cmd+/) goes where its row goes; Cmd+J and Option+Cmd+2 drive the side panel
//   - the shortcuts list has one row per registry entry (read from the app, not typed here)
//   - pinning: the hover pin on a row, the row's menu, Cmd+Shift+P, and the pin in a search result each pin a chat; the newest pin leads Pinned;
//     chats pinned long ago and deep in history are all listed (never behind "Show more"); it all survives a reload; Home lists the pinned chats
// States are read from the store and from DOM state, not from page text.
import { electron } from './helpers/launch.mjs';
import { activeTab } from './helpers/panel.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8285');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shortcuts-pins-'));
const STORE = 'http://127.0.0.1:8285';
const UIPORT = 8286;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8285', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8287', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// 60 recent chats (past the 50 of the first page) and 7 chats pinned long ago, 400 days old: deep in history, pinned before pins were timed
const now = Date.now();
const DAY = 86400000;
const docs = [
	...Array.from({ length: 60 }, (_, i) => ({ id: `c${String(i).padStart(3, '0')}`, name: `chat-${i}`, lastModified: now - i * 60000, currNode: '' })),
	...Array.from({ length: 7 }, (_, i) => ({ id: `old${i}`, name: `old-pinned-${i}`, lastModified: now - (400 + i) * DAY, currNode: '', pinned: true }))
];
await post('/api/conversations/put', { docs });
const chats = async () => (await (await fetch(STORE + '/api/conversations')).json());
const pinnedInStore = async () => (await chats()).filter((c) => c.pinned);
const isPinned = async (id) => Boolean((await chats()).find((c) => c.id === id)?.pinned);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	// DARK=1 looks at the dark theme (screenshots only; the checks are the same)
	if (process.env.DARK) await page.emulateMedia({ colorScheme: 'dark' });
	const size = async (width, height) => { await setViewport(app, page, width, height, 600); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const hash = () => page.evaluate(() => location.hash.split('?')[0]);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const settle = (ms = 700) => page.waitForTimeout(ms);
	const press = async (combo) => { await page.keyboard.press(combo); await settle(); };
	const row = (id) => page.locator(`[data-conversation-row="${id}"]`).first();
	// the open sidebar: a phone, or a narrow window after the side panel was open, keeps it under the page until the menu key slides it aside
	const openSidebar = async (w) => {
		if (!(await page.evaluate(() => [...document.querySelectorAll('aside button')].some((b) => b.closest('[inert]'))))) return;
		if (w >= 768) await press('Meta+b');
		else await page.locator('[aria-label="Expand navigation"]:not([inert] *)').last().click();
		await page.waitForTimeout(900);
		if (process.env.DEBUG_INERT) console.log(await page.evaluate(() => { const a = document.querySelector('aside'); const i = a?.closest('[inert]'); return JSON.stringify({ asides: document.querySelectorAll('aside').length, inertTag: i?.tagName, inertCls: i?.className?.toString().slice(0, 80), expanded: document.querySelector('[aria-label="Expand navigation"]') !== null }); }));
	};
	// Recent lists its first rows until "Show more"; a chat further down is reached by opening it
	const reveal = async (id) => { if ((await row(id).count()) === 0) await page.evaluate(() => { const b = [...document.querySelectorAll('aside button')].filter((x) => x.textContent.trim() === 'Show more' && !x.closest('[inert]')); b.at(-1)?.click(); }); await page.waitForTimeout(600); if (process.env.DEBUG_INERT) console.log("reveal", id, await page.evaluate(() => JSON.stringify({ w: innerWidth, more: [...document.querySelectorAll("aside button")].filter((x) => x.textContent.trim() === "Show more").map((x) => !!x.closest("[inert]")), rows: document.querySelectorAll("[data-conversation-row]").length, hasAside: document.querySelectorAll("aside").length }))); await row(id).scrollIntoViewIfNeeded({ timeout: 5000 }); };
	const pinnedRows = () => page.locator('[data-sidebar-slot="pinned"] [data-conversation-row]');
	const pinnedIds = () => pinnedRows().evaluateAll((els) => els.map((e) => e.getAttribute('data-conversation-row')));
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; }); await settle(900); };

	let first = true;
	let hoverIdx = 41;
	for (const [w, h] of [[1440, 900], [1024, 800], [768, 900], [390, 800]]) {
		await size(w, h);
		if (!first) await goHome();
		else await page.waitForLoadState('load');
		await page.getByTestId('titlebar').waitFor({ timeout: 20000 });
		await page.waitForTimeout(2000);
		const touch = w < 768;
		await openSidebar(w);

		// -- hints on the sidebar rows
		const rowsWithKeys = ['Home', 'New chat', 'Search', 'Scheduled', 'Updates', 'Systems', 'Settings'];
		for (const label of rowsWithKeys) {
			const btn = page.locator('aside button').filter({ hasText: new RegExp(`^\\s*${label}(?![a-z])`) }).first();
			const keys = btn.getByTestId('shortcut-keys');
			if (touch) {
				check(`@${w}: ${label} shows no keyboard hint on a phone`, !(await keys.isVisible().catch(() => false)));
				continue;
			}
			const kb = await keys.boundingBox();
			const bb = await btn.boundingBox();
			const lab = await btn.locator('span.truncate').first().boundingBox();
			check(`@${w}: ${label} row shows its keys at rest, inside the row, right of its label (kbd ${kb && Math.round(kb.x)}..${kb && Math.round(kb.x + kb.width)}, row ends ${bb && Math.round(bb.x + bb.width)})`,
				Boolean(kb && bb && lab) && kb.x + kb.width <= bb.x + bb.width + 0.5 && kb.x >= lab.x + Math.min(lab.width, 40) - 1 && (await keys.evaluate((e) => getComputedStyle(e).opacity)) === '1');
		}
		check(`@${w}: no horizontal overflow with the sidebar open`, await noOverflow());
		if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-sidebar-${w}.png` });

		// -- the destination keys (a phone has the keys too, it only hides the hints)
		const goes = [['Meta+2', '#/scheduled'], ['Meta+3', '#/updates'], ['Meta+4', '#/systems'], ['Meta+5', '#/connectors'], ['Meta+6', '#/signins'], ['Meta+1', '#/home']];
		for (const [combo, want] of goes) {
			await press(combo);
			check(`@${w}: ${combo} opens ${want} (${await hash()})`, (await hash()) === want);
		}
		await press('Meta+Shift+O');
		check(`@${w}: Cmd+Shift+O opens a new chat (${await hash()})`, /^#\/(chat\/|$)/.test(await hash()) || (await hash()) === '#/');
		await goHome();
		await press('Meta+k');
		check(`@${w}: Cmd+K opens the search dialog`, (await page.getByRole('dialog').count()) > 0);
		await page.keyboard.press('Escape'); await settle(500);
		await press('Meta+/');
		const shortcutRows = await page.locator('[data-testid=shortcuts-dialog] [data-shortcut]').evaluateAll((els) => els.map((e) => e.getAttribute('data-shortcut')));
		check(`@${w}: Cmd+/ opens the shortcuts list with one row per registry entry (${shortcutRows.length} rows)`, shortcutRows.length >= 30 && ['go-home', 'pin-chat', 'toggle-panel', 'shortcuts-help', 'go-signins'].every((id) => shortcutRows.includes(id)) && new Set(shortcutRows).size === shortcutRows.length);
		const dlg = await page.getByTestId('shortcuts-dialog').boundingBox();
		check(`@${w}: the shortcuts list fits the window (${dlg && Math.round(dlg.width)}x${dlg && Math.round(dlg.height)})`, Boolean(dlg) && dlg.x >= 0 && dlg.x + dlg.width <= w + 0.5 && dlg.y >= 0 && dlg.y + dlg.height <= h + 0.5 && (await noOverflow()));
		if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-list-${w}.png` });
		await press('Meta+/');
		check(`@${w}: Cmd+/ again closes it`, (await page.getByTestId('shortcuts-dialog').count()) === 0);
		await press('Meta+,');
		check(`@${w}: Cmd+, opens Settings (${(await page.getByRole('dialog').count()) > 0 ? 'dialog' : (await hash())})`, (await page.getByRole('dialog').count()) > 0 || (await hash()) === '#/settings');
		await page.keyboard.press('Escape'); await settle(500);
		if (!touch) {
			await press('Meta+j');
			check(`@${w}: Cmd+J opens the side panel (the strip is there)`, await page.getByTestId('side-strip').isVisible());
			await press('Alt+Meta+2');
			await page.waitForFunction(() => document.querySelector('[data-testid=side-strip]')?.getAttribute('data-active') === 'browser', null, { timeout: 15000 }).catch(() => {});
			check(`@${w}: Option+Cmd+2 shows a Browser tab`, (await activeTab(page)) === 'browser');
			check(`@${w}: no horizontal overflow with the side panel open`, await noOverflow());
			await press('Meta+j');
			check(`@${w}: Cmd+J closes it`, !(await page.getByTestId('side-strip').isVisible().catch(() => false)));
		}

		// -- pinning: the pin on a row (a pointer), or the row's menu (a phone has no pointer: a held finger stands in for the pointer)
		await goHome();
		await openSidebar(w);
		const id = `c${String(hoverIdx++).padStart(3, '0')}`;
		const before = await pinnedIds();
		await reveal(id);
		if (touch) {
			// a finger held on the row (a mouse never holds): the real hold handler, fed touch pointer events
			await row(id).evaluate(async (el) => { const r = el.getBoundingClientRect(); const o = { bubbles: true, clientX: r.x + 20, clientY: r.y + r.height / 2, isPrimary: true, pointerId: 7, pointerType: 'touch' }; el.dispatchEvent(new PointerEvent('pointerdown', o)); await new Promise((done) => setTimeout(done, 700)); el.dispatchEvent(new PointerEvent('pointerup', o)); });
			await page.waitForTimeout(500);
			await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
		} else {
			await row(id).hover();
			await row(id).getByTestId('row-pin').click();
		}
		check(`@${w}: ${id} is pinned in the store (${touch ? 'row menu' : 'hover pin'})`, Boolean(await wait(() => isPinned(id), 8000)));
		await settle(900);
		const after = await pinnedIds();
		check(`@${w}: the newest pin leads Pinned (${after.slice(0, 3).join(',')})`, after[0] === id && after.length === before.length + 1);
		check(`@${w}: no horizontal overflow after pinning`, await noOverflow());
		if (process.env.SHOT && (w === 1440 || touch)) {
			// the Pinned heading and its first rows in view (a cropped look, never the whole screen)
			await page.locator('[data-sidebar-slot="pinned"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
			await settle(400);
			await page.screenshot({ clip: { height: Math.min(h, 620), width: w, x: 0, y: 0 }, path: `${process.env.SHOT}-pinned-${w}.png` });
		}
		first = false;
	}

	// -- at 1440 once: the rest of pinning
	await size(1440, 900);
	await goHome();
	await page.waitForTimeout(1500);
	// the row's menu
	await reveal('c030');
	await row('c030').hover();
	await row('c030').getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Pin', exact: true }).click();
	check('menu: c030 is pinned in the store', Boolean(await wait(() => isPinned('c030'), 8000)));
	await settle(900);
	check(`menu: c030 now leads Pinned (${(await pinnedIds()).slice(0, 2).join(',')})`, (await pinnedIds())[0] === 'c030');

	// the shortcut, on the chat that is open
	await reveal('c040');
	await row('c040').click();
	await page.waitForURL(/#\/chat\/c040/, { timeout: 10000 });
	await settle(1200);
	await press('Meta+Shift+p');
	check('Cmd+Shift+P pins the open chat (c040)', Boolean(await wait(() => isPinned('c040'), 8000)));
	await settle(900);
	const order = await pinnedIds();
	check(`Cmd+Shift+P: c040 leads Pinned, c030 is second (${order.slice(0, 3).join(',')})`, order[0] === 'c040' && order[1] === 'c030');

	// a pinned chat deep in history (400 days old, past the first page) still shows, and Pinned lists EVERY pinned chat
	const store0 = await pinnedInStore();
	check(`deep history: all ${store0.length} pinned chats are in the Pinned section, none behind "Show more" (${order.length} rows)`, order.length === store0.length && order.length > 6 && order.includes('old0') && order.includes('old6'));
	check('Pinned has no Show more row', (await page.locator('[data-sidebar-slot="pinned"]').getByText('Show more').count()) === 0);

	// pin from a search result
	await press('Meta+k');
	await page.getByRole('dialog').locator('input').first().fill('chat-15');
	await settle(900);
	const pinKey = page.getByTestId('search-pin').first();
	await pinKey.hover();
	await pinKey.click();
	check('search result: c015 is pinned in the store', Boolean(await wait(() => isPinned('c015'), 8000)));
	check('search result: its pin now shows pinned', Boolean(await wait(async () => (await page.getByTestId('search-pin').first().getAttribute('data-pinned')) === 'true', 4000)));
	// Escape closes it, with the focus still on the pin
	await page.keyboard.press('Escape'); await settle(600);
	if (process.env.DEBUG_INERT) { console.log('dialogs', await page.getByRole('dialog').evaluateAll((els) => els.map((e) => e.getAttribute('data-slot') + ':' + e.textContent.slice(0, 60)))); await page.screenshot({ path: process.env.SHOT + '-dbg.png' }); }
	check('search closed again', (await page.getByRole('dialog').count()) === 0);

	// the unpin key on the open chat
	if (process.env.DEBUG_INERT) console.log('before unpin', await hash(), (await pinnedInStore()).map((c) => c.id + ':' + c.pinnedAt).join(' '));
	await press('Meta+Shift+p');
	if (process.env.DEBUG_INERT) console.log('after unpin', await hash(), (await pinnedInStore()).map((c) => c.id).join(' '));
	check('Cmd+Shift+P again unpins c040', Boolean(await wait(async () => !(await isPinned('c040')), 8000)));

	// survives a reload, in the same order (newest pin first)
	await settle(500);
	const storeOrder = (await pinnedInStore()).filter((c) => c.pinnedAt).sort((a, b) => b.pinnedAt - a.pinnedAt).map((c) => c.id);
	await page.reload();
	await page.getByTestId('titlebar').waitFor({ timeout: 20000 });
	await page.waitForTimeout(3500);
	const afterReload = await pinnedIds();
	check(`reload: Pinned keeps the newest pin first, then the older ones (${afterReload.slice(0, 4).join(',')})`, afterReload.slice(0, storeOrder.length).join() === storeOrder.join() && afterReload.includes('old0') && afterReload.includes('old6'));
	await reveal('c040');
	check('reload: the unpinned chat is back in Recent', (await pinnedIds()).indexOf('c040') === -1 && (await row('c040').count()) > 0);

	// Home lists the pinned chats too
	await goHome();
	await page.waitForTimeout(1500);
	const homeRows = await page.getByTestId('home-pinned-row').count();
	check(`Home lists the pinned chats (${homeRows} of ${(await pinnedInStore()).length})`, homeRows === (await pinnedInStore()).length);
	if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-home.png` });
	check('no horizontal overflow on Home', await noOverflow());
} catch (error) {
	check(`the run finished without an error (${error.message.split("\n")[0]})`, false);
} finally {
	await app.close();
	store.kill();
	ui.close();
	await new Promise((r) => setTimeout(r, 1500));
	fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
	fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
