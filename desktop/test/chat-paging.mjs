// A long chat is read a page at a time (C-106), in the REAL Electron app, against a THROWAWAY chat store (:8191) and a COPY of the built page
// pointed at it (helpers/page.mjs). The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched.
//   (cd ui/apps/chat && npm run build) first.
// A 600-message chat is seeded through the store's own API. At 1440, 1024, 768 and 390 it checks STATE, not page text:
//   - opening draws about a page of messages (not 600), at the bottom, with the newest message in the document
//   - the chat is not wider than the window; the right nav is there; "Load earlier messages" is a 44px+ target on touch widths
//   - scrolling to the top loads an older page (the number of drawn messages grows) and the message that was first does not move more than 2px
//   - while the page is on its way (held 1.5 s) the top block is skeleton rows of the SAME height as the button: nothing below it jumps
//   - the whole chat can be walked to its first message with no message drawn twice
// Screenshots of the loading state go to assets/screenshots/chat-paging-<width>.png.
import { electron } from './helpers/launch.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const shots = path.resolve(dir, '../assets/screenshots');
const STORE = 'http://127.0.0.1:8191';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-paging-'));
const UIPORT = 8192;
const UI = `http://127.0.0.1:${UIPORT}`;
const TOTAL = 600;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8191', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8193', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// root -> m1 -> m2 ... m600, a straight chat; the chat's currNode is the last message
const id = (n) => `m${String(n).padStart(4, '0')}`;
const rows = [{ id: 'root', convId: 'long', parent: null, children: [id(1)], role: 'system', type: 'root', content: '', timestamp: 1, toolCalls: '' }];
for (let n = 1; n <= TOTAL; n++) rows.push({ id: id(n), convId: 'long', parent: n === 1 ? 'root' : id(n - 1), children: n < TOTAL ? [id(n + 1)] : [], role: n % 2 ? 'user' : 'assistant', type: n % 2 ? 'user' : 'assistant', content: `Message number ${n}. ${'It says a few plain words so the row has some height. '.repeat(2)}`, timestamp: 1000 + n, toolCalls: '' });
await post('/api/conversations/put', { docs: [{ id: 'long', name: 'A long chat', lastModified: Date.now(), currNode: id(TOTAL) }] });
for (let at = 0; at < rows.length; at += 200) await post('/api/messages/put', { docs: rows.slice(at, at + 200) });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	let delayOlder = 0;

	await page.route('**/api/conversations/long/messages**', async (route) => {
		if (delayOlder && route.request().url().includes('cursor=')) await new Promise((r) => setTimeout(r, delayOlder));
		await route.continue();
	});

	// the page that scrolls: the app's main area from 768 up, the window below it
	const state = () => page.evaluate(() => {
		const main = document.querySelector('[data-app-scroll]');
		const area = main && main.scrollHeight > main.clientHeight ? main : document.scrollingElement;
		const rowsDrawn = [...document.querySelectorAll('[data-message-id]')];
		const ids = rowsDrawn.map((e) => e.getAttribute('data-message-id'));
		const first = rowsDrawn[0];
		const block = document.querySelector('[data-testid=chat-earlier]');
		const button = document.querySelector('[data-testid=chat-earlier-load]');
		return {
			drawn: ids.length, unique: new Set(ids).size, firstId: ids[0] ?? null, lastId: ids.at(-1) ?? null,
			firstTop: first ? Math.round(first.getBoundingClientRect().top) : null,
			scrollTop: Math.round(area.scrollTop), scrollHeight: area.scrollHeight, clientHeight: area.clientHeight,
			atBottom: area.scrollHeight - area.scrollTop - area.clientHeight < 8,
			docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth,
			blockHeight: block ? Math.round(block.getBoundingClientRect().height) : null,
			buttonHeight: button ? Math.round(button.getBoundingClientRect().height) : null,
			loading: Boolean(document.querySelector('[data-testid=chat-earlier-loading]'))
		};
	});
	const toTop = () => page.evaluate(() => { const main = document.querySelector('[data-app-scroll]'); const area = main && main.scrollHeight > main.clientHeight ? main : document.scrollingElement; area.scrollTop = 0; });

	for (const [w, h] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		await setViewport(app, page, w, h, 500);
		delayOlder = 0;
		await page.evaluate(() => { location.hash = '#/chat/long'; location.reload(); });
		await page.waitForLoadState('load');
		await page.waitForTimeout(2500);
		await wait(() => page.evaluate(() => document.querySelectorAll('[data-message-id]').length > 0));
		await page.waitForTimeout(1500);

		const opened = await state();
		console.log(`        open@${w}`, JSON.stringify(opened));
		check(`@${w}: opening draws a page, not the chat (${opened.drawn} rows of ${TOTAL})`, opened.drawn >= 10 && opened.drawn <= 110);
		check(`@${w}: it lands at the bottom, on the newest message (${opened.lastId})`, opened.atBottom && opened.lastId === id(TOTAL));
		check(`@${w}: no sideways overflow (${opened.docSW} <= ${opened.docCW})`, opened.docSW <= opened.docCW);
		check(`@${w}: the right nav is there`, navOk(await navKind(page), w));

		// the top of the chat, with the next page held back 1.5 s so the loading state can be seen
		// reduced motion: nothing loads by itself, so the click below is the only trigger and the measurements are exact
		await page.emulateMedia({ reducedMotion: 'reduce' });
		delayOlder = 1500;
		await toTop();
		await page.waitForTimeout(600);
		const resting = await state();
		if (resting.buttonHeight !== null && w < 768) check(`@${w}: "Load earlier messages" is a touch target (${resting.buttonHeight}px >= 44)`, resting.buttonHeight >= 44);
		await page.getByTestId('chat-earlier-load').click().catch(() => {});
		await page.waitForTimeout(300);
		const loading = await state();
		await page.screenshot({ path: path.join(shots, `chat-paging-${w}.png`) });
		check(`@${w}: while a page comes the top block is skeleton rows, the same height as before (${loading.blockHeight} == ${resting.blockHeight})`, loading.loading && loading.blockHeight === resting.blockHeight);
		check(`@${w}: nothing under the block moved while it loaded (first row top ${loading.firstTop} vs ${resting.firstTop})`, Math.abs(loading.firstTop - resting.firstTop) <= 2);

		await wait(() => page.evaluate(() => !document.querySelector('[data-testid=chat-earlier-loading]')), 15000);
		await page.waitForTimeout(500);
		const after = await state();
		console.log(`        after@${w}`, JSON.stringify(after));
		check(`@${w}: exactly one older page was added above (${resting.drawn} -> ${after.drawn} rows)`, after.drawn === resting.drawn + 50);
		check(`@${w}: the message that was first did not move (was at ${resting.firstTop}px, anchored)`, await page.evaluate((fid) => { const e = document.querySelector(`[data-message-id="${fid}"]`); return e ? Math.round(e.getBoundingClientRect().top) : null; }, resting.firstId).then((top) => top !== null && Math.abs(top - resting.firstTop) <= 2));

		await page.emulateMedia({ reducedMotion: 'no-preference' });

		// walk to the first message: no row drawn twice, and the button goes away at the start
		delayOlder = 0;
		for (let i = 0; i < 30; i++) {
			await toTop();
			await page.waitForTimeout(700);
			if (!(await page.getByTestId('chat-earlier').count())) break;
			await page.getByTestId('chat-earlier-load').click({ timeout: 2000 }).catch(() => {});
			await page.waitForTimeout(400);
		}
		const end = await state();
		check(`@${w}: walking up reaches the first message (${end.firstId}) with ${end.drawn} rows and none twice (${end.unique})`, end.firstId === id(1) && end.drawn === TOTAL && end.unique === TOTAL);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
