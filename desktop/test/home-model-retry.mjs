// C-172: Home says what happens while the chat model FAILS: "Retrying the chat model: try N of 3, next in Ns" (pulsing grey dot), then after
// the third try "Down: ..." (red dot) with a Restart button, and Margin stops trying. REAL Electron app, THROWAWAY store (:8251) and a FAKE
// llama-server (:8252, alive on /health but every completion is HTTP 500 "Compute error"), throwaway data dir and profile, window off screen.
// The fake is not a process Margin started, so nothing is restarted: the Restart button is only looked at (pressing it would stop the fake's port).
// Real time: the tries are 5 s, 15 s and 45 s apart, so the run takes about 80 s. Build the UI with the throwaway store first (see model-health.mjs).
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8251');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-retry-e2e-'));
const shots = process.env.SHOTS_DIR || path.join(tmp, 'shots');
fs.mkdirSync(shots, { recursive: true });
const STORE = 'http://127.0.0.1:8251';
const UI = 'http://127.0.0.1:8252';
const WIDTHS = [1440, 1024, 768, 390];
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const get = async (p) => (await fetch(STORE + p)).json();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

let failing = true;
const completions = [];
const fake = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
	if (pathname === '/health') return json(200, { status: 'ok' });
	if (pathname === '/slots') return json(200, [{ id: 0, is_processing: false }]);
	if (pathname === '/v1/chat/completions' && req.method === 'POST') {
		completions.push(Date.now());
		req.resume();
		return failing ? json(500, { error: { code: 500, message: 'Compute error.', type: 'server_error' } }) : json(200, { choices: [{ message: { role: 'assistant', content: 'h' } }] });
	}
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	json(200, {});
});
await new Promise((r) => fake.listen(8252, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8251', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', UI, '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	await page.emulateMedia({ colorScheme: 'dark' });
	const q = (id) => page.getByTestId(id);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const open = async (hash, ready) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await q(ready).waitFor({ timeout: 25000 }); };
	const modelPill = () => q('model-row').getByTestId('row-status');
	const modelDot = () => q('model-row').getByTestId('status-dot').getAttribute('data-state');

	const WIDTHS_USED = [1440, 390];
	const home = async (width) => {
		await page.setViewportSize({ width, height: 900 });
		await page.waitForTimeout(300);
		await open('#/home', 'home-systems-row');
	};
	const line = () => q('home-systems-attention').first().innerText().catch(() => '');
	const dot = () => q('home-systems-attention').first().getByTestId('status-dot').getAttribute('data-state').catch(() => null);

	// 1. the countdown is visible (at both widths), grey and pulsing, with no Restart button yet
	for (const width of WIDTHS_USED) {
		await home(width);
		const text = await wait(async () => { const t = await line(); return /Retrying the chat model: try \d of 3/.test(t) ? t : null; }, 30000);
		check(`retrying@${width}: Home says "${(text ?? '').trim()}"`, Boolean(text) && /next in \d+s/.test(text));
		check(`retrying@${width}: the dot is pulsing grey (starting), not amber and not red`, (await dot()) === 'starting');
		check(`retrying@${width}: no Restart button while it is still trying`, (await q('home-model-restart').count()) === 0);
		check(`retrying@${width}: no horizontal overflow`, await noOverflow());
		await page.screenshot({ path: path.join(shots, `retrying-${width}.png`) });
	}

	// 2. after the third try Margin stops and says Down, with the button
	await home(390);
	const down = await wait(async () => { const t = await line(); return /^Down: /.test(t.trim()) ? t : null; }, 120000);
	check('gave up: Home says Down after the last try', Boolean(down));
	const tries = (fs.existsSync(path.join(tmp, 'logs', 'model-health.log')) ? fs.readFileSync(path.join(tmp, 'logs', 'model-health.log'), 'utf8') : '').split('\n');
	const count = (event) => tries.filter((l) => l.includes(event)).length;
	for (const width of WIDTHS_USED) {
		await home(width);
		check(`gave up@${width}: the line says Down with a red dot`, /^Down: /.test((await line()).trim()) && (await dot()) === 'down');
		const button = q('home-model-restart');
		check(`gave up@${width}: one Restart button is shown`, (await button.count()) === 1 && /Restart/.test(await button.innerText()));
		if (width <= 768) check(`gave up@${width}: the button is at least 44px tall`, (await button.boundingBox()).height >= 44);
		check(`gave up@${width}: no horizontal overflow`, await noOverflow());
		await page.screenshot({ path: path.join(shots, `down-${width}.png`) });
	}
	const before = completions.length;
	await page.waitForTimeout(8000);
	const after = await get('/api/model/health');
	check('the route says gave_up after 3 tries', after.retry.phase === 'gave_up' && after.retry.attempt === 3);
	check('the log has one start, three tries and one gave_up', count('retry.start') === 1 && count('retry.try') === 3 && count('retry.gave_up') === 1);
	check('nothing restarted the fake (it is not a process Margin started): no restart line, and the fake still answers', count('retry.restart') === 0 && (await fetch(UI + '/health').then((r) => r.ok).catch(() => false)));
	check(`it stopped trying: ${completions.length - before} completions in the last 8 s (the gentle 30 s probe, not a loop)`, completions.length - before <= 1);

	// 3. the model answers again: the line and the button go away, and a new failure would get a fresh set of tries
	failing = false;
	const idle = await wait(async () => { const h = await get('/api/model/health'); return h.state === 'ok' && h.retry.phase === 'idle'; }, 90000);
	check('recovered: the route says ok and idle (the cached failure is at most 30 s old)', Boolean(idle));
	await home(1440);
	await wait(async () => /Model/.test(await q('home-systems-row').innerText()), 20000); // the line shows a skeleton until the status arrives
	await page.waitForTimeout(800);
	check('recovered: no line about the chat model and no button (the sandbox line is a different thing)', !/chat model/i.test((await q('home-systems-attention').allInnerTexts()).join(' ')) && (await q('home-model-restart').count()) === 0);
	console.log('screenshots in', shots);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	const stopped = new Promise((r) => store.once('exit', r));
	store.kill();
	await Promise.race([stopped, new Promise((r) => setTimeout(r, 8000))]);
	fake.close();
	fs.rmSync(profile, { recursive: true, force: true });
	if (!process.env.SHOTS_DIR) fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
