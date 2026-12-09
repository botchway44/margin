// The left sidebar must not flicker while the main content (or any other pane) scrolls and the stores poll, in the REAL Electron app,
// THROWAWAY store (:8241), page server (:8242), temp profile; the page is a copy of ui/apps/chat/dist (build it once: npm run build).
// A populated sidebar (3 pinned chats, 30 more, Updates unread) is watched while the main column scrolls and the
// window-visible refresh (which runs the updates poll) fires three times. It fails when, with no change to the rows themselves:
//   - a row of the sidebar is created or removed again (childList mutations that add or drop list items)
//   - a sidebar element's inline style (opacity, transform) or class changes again after the first settle (repeat transitions)
//   - the sidebar's pixels change from one captured frame to the next (capturePage of its box every 20 ms while the page scrolls), or any layout shift lands inside it
//   - a layer under the sidebar re-blurs: the sidebar has a backdrop filter while docked next to the page
// SIDEBAR_FLICKER_JSON=<file> writes the numbers (used to compare before and after a fix).
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { mainWindow, setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8241';
const UIPORT = 8242;
const UI = `http://127.0.0.1:${UIPORT}`;
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-flicker-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8241', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8243', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', detached: true });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a populated sidebar: 3 pinned chats, 30 more
const now = Date.now();
const docs = Array.from({ length: 33 }, (_, i) => ({ id: `c-${String(i).padStart(3, '0')}`, name: `Chat number ${i}`, lastModified: now - i * 60000, currNode: '', ...(i < 3 ? { pinned: true, pinnedAt: now - i * 1000 } : {}) }));
// one long chat, so the main column has something to scroll
const msgs = [];
for (let i = 0; i < 40; i++) {
	const prev = msgs[msgs.length - 1];
	const m = { id: `m-${i}`, convId: 'c-long', role: i % 2 === 0 ? 'user' : 'assistant', type: 'text', content: `Message ${i}. ` + 'A sentence that fills the line and goes on for a while. '.repeat(12), extra: [], parent: prev ? prev.id : '-1', children: [], timestamp: now - 900000 + i * 1000 };
	if (prev) prev.children.push(m.id);
	msgs.push(m);
}
docs.unshift({ id: 'c-long', name: 'A long chat', lastModified: now + 1000, currNode: msgs[msgs.length - 1].id, pinned: true, pinnedAt: now + 1000 });
await post('/api/conversations/put', { docs });
await post('/api/messages/put', { docs: msgs });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
const numbers = {};
const mainWin = (src, ...args) => mainWindow(app)(src, ...args);
try {
	const page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const [width, height] of [[1440, 900], [1024, 800]]) {
		await setViewport(app, page, width, height, 500);
		await page.evaluate(() => { location.hash = '#/chat/c-long'; location.reload(); });
		await page.waitForLoadState('load');
		const rows = page.locator('aside li');
		await wait(async () => (await rows.count()) >= 8);
		await page.waitForTimeout(2500); // first-mount transitions are over
		if (process.env.SIDEBAR_DEBUG) { console.log((await page.locator('aside').innerText()).slice(0, 600)); await page.screenshot({ path: process.env.SIDEBAR_DEBUG }); console.log(JSON.stringify(await page.evaluate(() => [...document.querySelector('aside').getAnimations({ subtree: true })].map((a) => (a.effect?.target?.tagName ?? '') + ' ' + (a.effect?.target?.className?.toString().slice(0, 50) ?? '') + ' ' + a.animationName + ' ' + (a.transitionProperty ?? ''))))); }
		const box = await page.locator('aside').boundingBox();
		check(`@${width}: the sidebar lists the seeded chats (${await rows.count()} rows)`, (await rows.count()) >= 8);

		// the pointer rests on the main column first, so leaving the sidebar's own hover tints is over before the watch starts
		const mainBox0 = await page.getByTestId('app-main').boundingBox();
		await page.mouse.move(mainBox0.x + mainBox0.width / 2, mainBox0.y + mainBox0.height / 2);
		await page.waitForTimeout(2500);
		// watch the sidebar from now on
		await page.evaluate(() => {
			const aside = document.querySelector('aside');
			const log = { added: 0, removed: 0, styleChanges: 0, opacityStyleChanges: 0, classChanges: 0, shifts: 0, shiftValue: 0, samples: [], animations: 0, kinds: {}, geo: {} };
			window.__sb = log;
			new MutationObserver((list) => {
				for (const m of list) {
					if (m.type === 'childList') {
						for (const n of m.addedNodes) if (n.nodeType === 1) log.added += 1;
						for (const n of m.removedNodes) if (n.nodeType === 1) log.removed += 1;
					} else if (m.attributeName === 'style') {
						log.styleChanges += 1;
						if (/opacity|transform|height/.test(m.target.getAttribute('style') ?? '')) log.opacityStyleChanges += 1;
						log.samples.push(`${m.target.tagName}.${(m.target.className?.baseVal ?? m.target.className ?? '').toString().slice(0, 40)} ${m.target.getAttribute('style')?.slice(0, 80)}`);
					} else if (m.attributeName === 'class') {
						log.classChanges += 1;
						log.samples.push(`class ${m.target.tagName} ${(m.target.className?.baseVal ?? m.target.className ?? '').toString().slice(0, 60)}`);
					}
				}
			}).observe(aside, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
			new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput && (e.sources ?? []).some((x) => x.node && aside.contains(x.node))) { log.shifts += 1; log.shiftValue += e.value; } }).observe({ type: 'layout-shift', buffered: false });
			// running web animations / transitions on any sidebar element, sampled each frame
			const tick = () => { const rr = aside.getBoundingClientRect(); const wk = `w${Math.round(rr.width * 10) / 10}x${Math.round(rr.height)}y${Math.round(rr.top)} fade${aside.style.getPropertyValue('--sidebar-fade')} lh${aside.querySelector('li')?.getBoundingClientRect().top | 0}`; log.geo[wk] = (log.geo[wk] ?? 0) + 1; for (const a of aside.getAnimations({ subtree: true })) { log.animations += 1; const k = `${a.effect?.target?.tagName}.${(a.effect?.target?.className?.toString() ?? '').slice(0, 50)} ${a.animationName ?? a.transitionProperty ?? ''}`; log.kinds[k] = (log.kinds[k] ?? 0) + 1; } requestAnimationFrame(tick); };
			requestAnimationFrame(tick);
		});

		// every frame the window paints, in the main process: the sidebar's pixels and whether the damage touches it
		await mainWin(`
			const fr = (globalThis.__fr = { frames: 0, changed: 0, last: '', on: false, busy: false });
			const r = a[0];
			globalThis.__frT = setInterval(async () => {
				if (!fr.on || fr.busy) return;
				fr.busy = true;
				try {
					const image = await w.webContents.capturePage({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(Math.min(r.height, 500)) });
					const bm = Buffer.from(image.toBitmap()); const size = image.getSize(); const h = String(bm.reduce((n, v, i) => (i % 13 === 0 ? (n * 31 + v) >>> 0 : n), 7)) + ':' + bm.length; ((fr.sizes ??= {})[bm.length] ??= 0); fr.sizes[bm.length] += 1;
					if (fr.lastBm && fr.lastBm.length === bm.length && h !== fr.last) { let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, maxd = 0, n = 0; for (let i = 0; i < bm.length; i += 4) { const d = Math.abs(bm[i] - fr.lastBm[i]) + Math.abs(bm[i + 1] - fr.lastBm[i + 1]) + Math.abs(bm[i + 2] - fr.lastBm[i + 2]); if (d) { const px = (i / 4) % size.width, py = Math.floor(i / 4 / size.width); x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); maxd = Math.max(maxd, d); n++; } } (fr.diffs ??= []).push({ x0, x1, y0, y1, maxd, n }); if (process.env.SIDEBAR_SHOTS && (fr.diffs.length <= 2)) { process.getBuiltinModule('node:fs').writeFileSync(process.env.SIDEBAR_SHOTS + '/a' + fr.diffs.length + '.png', fr.lastImg.toPNG()); process.getBuiltinModule('node:fs').writeFileSync(process.env.SIDEBAR_SHOTS + '/b' + fr.diffs.length + '.png', image.toPNG()); } }
					fr.lastBm = bm; fr.lastImg = image;
					fr.frames += 1;
					if (fr.last && h !== fr.last && fr.last.endsWith(':' + bm.length)) { fr.changed += 1; (fr.at ??= []).push(Date.now() % 100000); }
					fr.last = h;
				} catch (e) { fr.err = String(e); } finally { fr.busy = false; }
			}, 20);
		`, { x: box.x, y: box.y, width: box.width, height: box.height });
		const ev = [];
		const hashes = new Set();
		const shot = async () => { const b = await page.screenshot({ clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 640) } }); hashes.add(crypto.createHash('sha1').update(b).digest('hex')); };
		const mainBox = await page.getByTestId('app-main').boundingBox();
		await page.mouse.move(mainBox.x + mainBox.width / 2, mainBox.y + mainBox.height / 2);
		await shot();
		await mainWin('globalThis.__fr.on = true;');
		// scroll the main content, with the polls and a window-visible refresh and a new chat firing in between
		for (let i = 0; i < 24; i++) {
			ev.push(`wheel${i}@${Date.now() % 100000}`);
			await page.mouse.wheel(0, i < 12 ? 300 : -300);
			if (i === 4 || i === 10 || i === 16) await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); if (i === 4 || i === 10 || i === 16) ev.push(`event${i}@${Date.now() % 100000}`);
			await page.waitForTimeout(90);
			await shot();
		}
		await page.waitForTimeout(600);
		const fr = await mainWin('globalThis.__fr.on = false; clearInterval(globalThis.__frT); return { ...globalThis.__fr };');
		const log = await page.evaluate(() => window.__sb);
		const filter = await page.evaluate(() => { const a = document.querySelector('aside'); const s = getComputedStyle(a); return { backdrop: s.backdropFilter, bg: s.backgroundColor, pos: s.position, will: s.willChange }; });
		console.log('        timeline', JSON.stringify({ changeAt: fr.at, ev, diffs: (fr.diffs ?? []).slice(0, 8), err: fr.err, sizes: fr.sizes })); delete fr.lastBm; delete fr.lastImg; delete fr.diffs;
		numbers[width] = { ...log, fr, distinctSidebarFrames: hashes.size, filter };
		console.log(`        @${width}`, JSON.stringify({ fr, ...log, samples: log.samples.slice(0, 8), distinctSidebarFrames: hashes.size, filter }));
		check(`@${width}: no sidebar element was created or removed while the page scrolls and the polls run (${log.added} added, ${log.removed} removed)`, log.added === 0 && log.removed === 0);
		check(`@${width}: no inline style or class change repeats on the sidebar (${log.styleChanges} style, ${log.classChanges} class)`, log.styleChanges === 0 && log.classChanges <= 4);
		check(`@${width}: no transition or animation runs on the sidebar after it settled (${log.animations} animation-frames)`, log.animations === 0);
		check(`@${width}: while the main column scrolls the sidebar is not repainted (${fr.changed} of ${fr.frames} captured frames differ)`, fr.changed === 0);
		check(`@${width}: no layout shift inside the sidebar (${log.shifts})`, log.shifts === 0);
		check(`@${width}: the docked sidebar has no backdrop filter (${filter.backdrop})`, filter.backdrop === 'none');
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	if (process.env.SIDEBAR_FLICKER_JSON) fs.writeFileSync(process.env.SIDEBAR_FLICKER_JSON, JSON.stringify(numbers, null, 1));
	await app.close().catch(() => {});
	try { process.kill(-store.pid); } catch { store.kill(); }
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(dist, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
