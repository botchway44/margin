// A new build must reach the person: the window runs the real Electron app against a THROWAWAY store (:8231), page server (:8232), fake model (:8233) and ONE temp profile that
// lives across the whole run (the service worker and its cache live in the profile, exactly as in the person's app).
// Found 2026-12-10 (C-204): the owner's rebuilt Margin still showed the OLD Home (no "N urgent", no Needs you row) because the page worker serves the build it first cached
// until someone clicks "Reload" on a small card that sits under the toasts. Marker builds A, B, C are copies of the real page with a different version and a window.__build marker.
// Checks: build A is cached and runs; the app is relaunched against B (a person opens the app after a rebuild) -> within 20 s it is running B without anyone clicking;
// then C appears while the page has been open a while -> the page is NOT yanked (still B), and the "Update available" card is the way (clicking Reload gives C).
import { electron } from './helpers/launch.mjs';
import { pageCopy } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'update-e2e-'));
const STORE = 'http://127.0.0.1:8231';
const UI = 'http://127.0.0.1:8232';
const MODEL = 8233;
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const builds = {};
for (const name of ['A', 'B', 'C']) {
	const root = path.join(tmp, `page-${name}`);
	pageCopy(root, STORE);
	const entry = fs.readdirSync(path.join(root, '_app/immutable/entry')).find((f) => f.startsWith('app.'));
	fs.appendFileSync(path.join(root, '_app/immutable/entry', entry), `;window.__build=${JSON.stringify(name)};\n`);
	const stamp = String(Date.now() + name.charCodeAt(0));
	fs.writeFileSync(path.join(root, '_app/version.json'), JSON.stringify({ version: stamp }));
	const sw = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
	fs.writeFileSync(path.join(root, 'service-worker.js'), sw.replace(/version:`\d+`/, `version:\`${stamp}\``));
	builds[name] = root;
}
let serving = 'A';
const ui = http.createServer((req, res) => {
	const dist = builds[serving];
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(8232, '127.0.0.1', r));
const model = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(req.method === 'GET' ? JSON.stringify([{ id: 0, is_processing: false }]) : JSON.stringify({ choices: [{ message: { content: 'ok' } }] })); });
await new Promise((r) => model.listen(MODEL, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', `http://127.0.0.1:${MODEL}`, '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
const build = (page) => page.evaluate(() => window.__build).catch(() => null);
let app = null;
try {
	// 1. the first run: build A, and its worker takes control of the page
	app = await launch();
	let page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await wait(async () => { await page.evaluate(() => { location.hash = '#/home'; }).catch(() => {}); return page.getByTestId('home-header').isVisible(); }, 30000);
	await page.getByTestId('home-header').waitFor({ timeout: 30000 }).catch(async (e) => { console.log('DIAG', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 300)); throw e; });
	check('1: the first window runs build A', (await build(page)) === 'A');
	check('1b: the worker cached it and controls the page after one reload', Boolean(await wait(async () => { await page.reload(); await page.getByTestId('home-header').waitFor({ timeout: 30000 }); return page.evaluate(() => Boolean(navigator.serviceWorker.controller)); }, 30000)));
	await app.close();

	// 2. a rebuild, then the person opens the app: it must be running the new build without anyone clicking anything
	serving = 'B';
	app = await launch();
	page = await app.firstWindow();
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const got = await wait(async () => (await build(page)) === 'B', 20000);
	check(`2: after a rebuild the freshly opened app ends up on build B by itself (now: ${await build(page)})`, got);

	// 3. a build that lands while the page has been open a while must NOT reload it (the person may be mid-task): the card is the way
	await page.waitForTimeout(20000);
	serving = 'C';
	await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r?.update(); });
	const card = await wait(async () => page.getByText('Update available').count(), 20000);
	check('3: a later build shows the "Update available" card and does not reload the page (still B)', card && (await build(page)) === 'B');
	if (card) {
		await page.getByRole('button', { name: 'Reload' }).click();
		check('3b: Reload on the card lands on build C', Boolean(await wait(async () => (await build(page)) === 'C', 20000)));
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app?.close().catch(() => {});
	const stopped = new Promise((r) => store.once('exit', r));
	store.kill();
	await Promise.race([stopped, new Promise((r) => setTimeout(r, 8000))]);
	ui.close();
	model.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
