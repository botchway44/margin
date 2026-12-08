// The app shell never scrolls, in the REAL Electron app, against a THROWAWAY chat store (:8181) and this worktree's UI build, which must
// have been built with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8181 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder,
// a fake page server on :8182 that answers /health and serves dist.
// 768 and up the shell is one viewport tall and the page column scrolls; a phone keeps the document scroll (its bars are fixed).
// Checks, on /home and on the new-chat route at 1440 and 390 (and 1024 / 768 measured too):
//   - the document does not scroll (documentElement.scrollHeight <= clientHeight)
//   - after mouse-wheel scrolling over the main content, window.scrollY is 0 and the sidebar top has not moved
//   - with enough tasks seeded that Home is taller than the window, the MAIN content area scrolls (scrollTop changes) and the sidebar stays put
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-scroll-'));
const STORE = 'http://127.0.0.1:8181';
const UIPORT = 8182;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8181', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8183', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	const open = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.waitForLoadState('load'); await page.waitForTimeout(2500); };
	// the first element of the sidebar (the aside) and the main column; numbers only, no page text
	const measure = () => page.evaluate(() => {
		const aside = document.querySelector('aside');
		const doc = document.documentElement;
		const main = document.querySelector('[data-testid=app-main]');
		return { scrollHeight: doc.scrollHeight, clientHeight: doc.clientHeight, scrollY: window.scrollY, asideTop: aside ? Math.round(aside.getBoundingClientRect().top) : null, keyTop: (() => { const k = document.querySelector('button[aria-label$=" navigation"]'); return k ? Math.round(k.getBoundingClientRect().top) : null; })(), mainScrollTop: main ? main.scrollTop : null, mainScrollable: main ? main.scrollHeight > main.clientHeight : null };
	});
	const wheel = async (width, height) => { await page.mouse.move(Math.round(width * 0.6), Math.round(height * 0.5)); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(80); } await page.waitForTimeout(400); };

	const run = async (label, hash, widths, tall) => {
		for (const [w, h] of widths) {
			await size(w, h);
			await open(hash);
			// "On my list" is a folded section on Home: open it so the seeded tasks make the page tall
			if (tall) { const fold = page.getByTestId('home-fold-list'); await fold.waitFor({ timeout: 20000 }); if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click(); await page.waitForTimeout(300); }
			const before = await measure();
			await wheel(w, h);
			const after = await measure();
			console.log(`        ${label}@${w}x${h}`, JSON.stringify({ before, after }));
			// a phone (under 768) keeps the document scroll by design: its bars are fixed to the screen
			if (w >= 768) {
				check(`${label}@${w}: the document does not scroll (scrollHeight ${before.scrollHeight} <= clientHeight ${before.clientHeight})`, before.scrollHeight <= before.clientHeight);
				check(`${label}@${w}: wheel over the content leaves the window at scrollY ${after.scrollY} (want 0)`, after.scrollY === 0);
			}
			if (w < 768) check(`${label}@${w}: the fixed menu key stays at ${before.keyTop} (is ${after.keyTop})`, after.keyTop === before.keyTop);
			if (before.asideTop !== null && w >= 768) check(`${label}@${w}: the sidebar top stays at ${before.asideTop} (is ${after.asideTop})`, after.asideTop === before.asideTop);
			if (tall && w >= 768) {
				check(`${label}@${w}: the main area is scrollable and scrolled (scrollTop ${after.mainScrollTop})`, after.mainScrollable === true && after.mainScrollTop > 0);
			}
		}
	};

	// Home never overflows sideways, at any width, in both themes, with the model offline (store up, llama-server down: the page
	// server answers {} for it, so Home sits at "Loading…" with its sections empty)
	for (const [theme, w, sidebar] of [...['light', 'dark'].flatMap((t) => [320, 390, 768, 1024, 1440].map((x) => [t, x, null])), ['light', 768, 355], ['light', 1024, 355], ['dark', 768, 355]]) {
		{
			await size(w, 900);
			await page.evaluate((sw) => { if (sw) localStorage.setItem('Margin.sidebarWidth', String(sw)); else localStorage.removeItem('Margin.sidebarWidth'); }, sidebar);
			await open('#/home');
			await page.evaluate((t) => document.documentElement.classList.toggle('dark', t === 'dark'), theme);
			await page.waitForTimeout(400);
			const o = await page.evaluate(() => {
				const doc = document.documentElement;
				const main = document.querySelector('[data-testid=app-main]');
				const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > doc.clientWidth + 1 && e.getBoundingClientRect().width > 0 && !e.closest('[aria-hidden=true]') && getComputedStyle(e).position !== 'fixed').slice(0, 4).map((e) => `${e.tagName.toLowerCase()}[${(e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.textContent || '').slice(0, 30)}] ${String(e.className).slice(0, 50)} right=${Math.round(e.getBoundingClientRect().right)}`);
				return { docSW: doc.scrollWidth, docCW: doc.clientWidth, mainSW: main.scrollWidth, mainCW: main.clientWidth, wide };
			});
			if (o.docSW > o.docCW || o.mainSW > o.mainCW) console.log('        overflow', theme, w, JSON.stringify(o));
			check(`overflow ${theme}@${w}${sidebar ? ` (sidebar ${sidebar}px)` : ''}: document (${o.docSW} <= ${o.docCW}) and main (${o.mainSW} <= ${o.mainCW}) do not scroll sideways`, o.docSW <= o.docCW && o.mainSW <= o.mainCW);
		}
	}
	await page.evaluate(() => document.documentElement.classList.remove('dark'));

	await run('home-short', '#/home', [[1440, 900], [1024, 768], [768, 1024], [390, 844]], false);
	await run('newchat', '#/', [[1440, 900], [1024, 768], [768, 1024], [390, 844]], false);

	// the tall case: enough tasks that Home is taller than the window
	for (let i = 0; i < 40; i++) await post('/api/tasks/create', { title: `Seeded task ${i + 1} to make Home taller than the window`, details: 'filler', source: 'test' });
	await run('home-tall', '#/home', [[1440, 900], [390, 844]], true);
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
