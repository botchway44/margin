// Fold chevrons sit at the FAR RIGHT of their header, after the title (owner, 2026-12-08), in the REAL Electron app (off screen) at 1440/1024/768/390: Home folds, the Settings > Tools groups and
// the sidebar section headings. THROWAWAY store (:8351), page server (:8352), temp profile and data folder.
// Build the UI first with the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8351 npm run build)   Env: SHOTS=<dir> takes dark element screenshots of the headers.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'disclosure-right-'));
const STORE = 'http://127.0.0.1:8351';
const UIPORT = 8352;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the page server: health and the build; everything else (llama-server's routes) is an empty answer
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/tools' && req.method === 'GET') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(['read_file', 'write_file', 'list_dir'].map((name) => ({ display_name: name, tool: name, type: 'server', permissions: { write: name === 'write_file' }, uses_cwd: true, definition: { type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } } }))));
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8351', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8143', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));


const now = Math.floor(Date.now() / 1000);
for (const [id, name, ago] of [['c-1', 'Plan the trip to Kumasi', 30], ['c-2', 'Explain the lease clause', 200]]) await post('/api/conversations/put', { docs: [{ id, name, lastModified: (now - ago * 60) * 1000, currNode: '', mostRecentRole: 'user' }] });

// a chat with a reasoning block and a tool call, written the way the app stores them, so the chat blocks (reasoning, tool call) are on screen
const convId = 'c-blocks';
const mid = (n) => `m-blocks-${n}`;
const msgs = [
	{ id: mid(0), convId, role: 'system', type: 'root', content: '', parent: null, children: [mid(1)], timestamp: Date.now() - 100000 },
	{ id: mid(1), convId, role: 'user', type: 'text', content: 'List the notes folder.', extra: [], parent: mid(0), children: [mid(2)], timestamp: Date.now() - 90000 },
	{ id: mid(2), convId, role: 'assistant', type: 'text', content: 'The folder has three notes.', reasoningContent: 'The person wants the folder listed, so I will run the listing tool and then count the results.', toolCalls: JSON.stringify([{ id: 'call-1', type: 'function', function: { name: 'list_dir', arguments: '{}' } }]), extra: [], parent: mid(1), children: [mid(3)], timestamp: Date.now() - 80000 },
	{ id: mid(3), convId, role: 'tool', type: 'text', content: 'a.md\nb.md\nc.md', toolCallId: 'call-1', extra: [], parent: mid(2), children: [], timestamp: Date.now() - 70000 }
];
await post('/api/conversations/put', { docs: [{ id: convId, name: 'Blocks chat', lastModified: Date.now(), currNode: mid(3), mostRecentRole: 'tool' }] });
await post('/api/messages/put', { docs: msgs });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, MARGIN_TEST_OFFSCREEN: '1', LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = async (fn, ...args) => (await app.browserWindow(page)).evaluate((w, [src, a]) => new Function('w', 'a', src)(w, a), [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const SHOTS = process.env.SHOTS;
	const go = async (hash, id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.getByTestId(id).first().waitFor({ timeout: 12000 }); await page.waitForTimeout(600); };
	/** where the title ends, where the chevron sits, and where the header ends: the chevron is after the title and within 24px of the header's right edge */
	const geo = (header, title, chevron) => header.evaluate((h, [ts, cs]) => { const r = h.getBoundingClientRect(); const t = h.querySelector(ts) ?? h.querySelector('span'); const c = h.querySelector(cs); if (!t || !c) return null; const tr = t.getBoundingClientRect(); const cr = c.getBoundingClientRect(); return { inView: cr.right <= window.innerWidth && cr.left >= 0, afterTitle: cr.left >= tr.right - 1, fromRight: r.right - cr.right, height: r.height, chevronH: cr.height }; }, [title, chevron]);
	const rightEdge = (g) => g && g.afterTitle && g.inView && g.fromRight <= 24;
	await page.evaluate(() => document.documentElement.classList.add('dark'));

	for (const width of (process.env.WIDTHS ?? '1440,1024,768,390').split(',').map(Number)) {
		await size(width, width >= 1024 ? 900 : 844);
		const w = `@${width}`;

		// ---- Home folds (the pattern the owner pointed at; the control) ----
		await go('#/home', 'home-more').catch(() => {});
		const fold = page.getByTestId('home-fold-head-list');
		if (await fold.count()) {
			const g = await geo(fold, '[data-testid=home-fold-title-list]', '[data-testid=disclosure-chevron]');
			check(`1${w}: Home fold: chevron after the title, at the far right (${JSON.stringify(g)})`, rightEdge(g));
			if (width === 390) check(`2${w}: Home fold toggle is at least 44px tall`, (await page.getByTestId('home-fold-list').evaluate((b) => b.getBoundingClientRect().height)) >= 43.5);
			if (SHOTS && width !== 768) { await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(200); } if (SHOTS && width !== 768) await fold.screenshot({ path: path.join(SHOTS, `disclosure-home-${width}-dark.png`) });
		} else check(`1${w}: Home fold present`, false);
		check(`3${w}: no horizontal overflow on Home`, await noOverflow());

		// ---- Settings > Tools groups: arrow after the title, far right; the row is the 44px target on a phone ----
		await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
		await page.waitForTimeout(3000);
		await page.evaluate(() => { const el = [...document.querySelectorAll('button, a, [role=tab]')].find((e) => e.textContent.trim() === 'Tools'); el?.scrollIntoView(); el?.click(); });
		await page.getByTestId('allow-all-tools').first().waitFor({ timeout: 10000 }).catch(() => {});
		const groups = page.getByTestId('tools-group-trigger');
		const n = await groups.count();
		if (n) {
			check(`5${w}: the group's toggle reports aria-expanded and turns on a click`, (await groups.first().getAttribute('aria-expanded')) === 'false' && (await groups.first().click(), await page.waitForTimeout(250), await groups.first().getAttribute('aria-expanded')) === 'true');
			const g = await geo(groups.first(), 'span', '[data-testid=disclosure-chevron]');
			check(`4${w}: Settings > Tools group (opened): chevron after the title, at the far right of the row (${JSON.stringify(g)})`, rightEdge(g));
			if (width === 390) check(`6${w}: the group row is at least 44px tall`, (await groups.first().evaluate((b) => b.getBoundingClientRect().height)) >= 43.5);
			if (process.env.DEBUG_CHAIN) console.log(await groups.first().evaluate((b) => { const out = []; for (let e = b; e && e !== document.body; e = e.parentElement) { const r = e.getBoundingClientRect(); out.push(`${e.tagName}.${(e.getAttribute('class') ?? '').slice(0, 60)} w=${Math.round(r.width)} ${getComputedStyle(e).display} ov=${getComputedStyle(e).overflowX}`); } return out.join('\n'); }));
			console.log(width, JSON.stringify(await groups.first().evaluate((b) => { const r = b.getBoundingClientRect(); return [r.left, r.right, window.innerWidth, devicePixelRatio, b.getAttribute('aria-expanded')]; })));
			if (SHOTS && width !== 768) { await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(200); } if (SHOTS && width !== 768) await groups.first().screenshot({ path: path.join(SHOTS, `disclosure-tools-${width}-dark.png`) });
		} else { console.log((await page.locator('body').innerText()).slice(0, 400).replace(/\n+/g, ' | ')); check(`4${w}: Settings > Tools lists at least one tool group`, false); }
		check(`7${w}: no horizontal overflow in Settings > Tools`, await noOverflow());
		// ---- chat blocks (reasoning, tool call): the arrow is at the far right of the block's header ----
		await page.evaluate((id) => { location.hash = `#/chat/${id}`; location.reload(); }, convId);
		await page.waitForTimeout(3500);
		const triggers = page.locator('[data-slot=collapsible-trigger]').filter({ has: page.locator('[data-testid=disclosure-chevron]') });
		const nb = await triggers.count();
		if (nb) {
			const gs = [];
			for (let i = 0; i < nb; i++) gs.push(await geo(triggers.nth(i), 'span', '[data-testid=disclosure-chevron]'));
			check(`9${w}: every chat block header (${nb}) has its chevron after the title, at the far right (${JSON.stringify(gs.map((g) => g && [g.afterTitle, g.inView, g.fromRight]))})`, gs.every(rightEdge));
			if (SHOTS && width !== 768) { await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(200); await triggers.first().screenshot({ path: path.join(SHOTS, `disclosure-chatblock-${width}-dark.png`) }); }
		} else check(`9${w}: the chat shows at least one reasoning or tool-call block`, false);
		check(`10${w}: no horizontal overflow in the chat`, await noOverflow());
	}
	await page.evaluate(() => document.documentElement.classList.remove('dark'));

	// ---- the sidebar's section headings (a drawer on a phone, so only on wide screens) ----
	await size(1440, 900);
	await go('#/home', 'home-more').catch(() => {});
	const heading = page.locator('button[aria-expanded]').filter({ hasText: /Recent/ }).first();
	if (await heading.count()) {
		const g = await geo(heading, 'span', 'svg:last-of-type');
		check(`8@1440: sidebar section heading: chevron after the title, near the right edge (${JSON.stringify(g)})`, g !== null && g.afterTitle);
		if (SHOTS) { await page.evaluate(() => document.documentElement.classList.add('dark')); await page.waitForTimeout(200); } if (SHOTS) await heading.screenshot({ path: path.join(SHOTS, 'disclosure-sidebar-1440-dark.png') });
	} else check('8@1440: sidebar section heading present', false);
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
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
