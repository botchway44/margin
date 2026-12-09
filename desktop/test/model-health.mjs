// C-119: a model that is ALIVE but cannot answer must not look healthy. REAL Electron app against a THROWAWAY store (:8241), page server and FAKE
// llama-server (:8242, one server: it serves the built page like llama-server does AND answers /health, /slots, /v1/chat/completions) and a temp profile.
// The window is kept off every display (desktop/test-mode.js via MARGIN_TEST_OFFSCREEN). Build the UI with the throwaway store first:
// The fake is ALIVE (/health 200) but every completion is HTTP 500 "Compute error". At 1440, 1024, 768 and 390 the Systems page must show a RED
// "Running but failing" (not green "Running"), the reason sentence and a Restart button; Home's Systems line says so too; the activity chart says so.
// Then the fake starts answering: the page flips to green "Running" at every width. No horizontal overflow, 44px targets on touch widths.
// The Restart button is only looked at, never pressed: pressing it would stop the fake's port.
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
const dist = pageFor('http://127.0.0.1:8241');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'model-health-e2e-'));
const shots = process.env.SHOTS_DIR || path.join(tmp, 'shots');
fs.mkdirSync(shots, { recursive: true });
const STORE = 'http://127.0.0.1:8241';
const UI = 'http://127.0.0.1:8242';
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
await new Promise((r) => fake.listen(8242, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8241', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', UI, '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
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

	const verify = async (width, want) => {
		await page.setViewportSize({ width, height: 900 });
		await page.waitForTimeout(400);
		await open('#/systems', 'model-row');
		const words = want === 'failing' ? 'Running but failing' : 'Running';
		const got = await wait(async () => ((await modelPill().innerText().catch(() => '')).trim() === words ? words : null), 45000);
		check(`${want}@${width}: the Chat model row says "${words}"`, got === words);
		check(`${want}@${width}: its dot is ${want === 'failing' ? 'red (down)' : 'green (running)'}`, (await modelDot()) === (want === 'failing' ? 'down' : 'running'));
		if (want === 'failing') {
			check(`failing@${width}: the plain reason is on the row`, /on but cannot answer\. This usually clears after a restart\./.test(await q('model-row').innerText()));
			const restart = q('model-row').getByRole('button', { name: /Restart/ });
			check(`failing@${width}: a Restart button is right there`, (await restart.count()) === 1);
			if (width <= 768) check(`failing@${width}: Restart is at least 44px tall`, (await restart.boundingBox()).height >= 44);
			check(`failing@${width}: the activity chart says so too`, /Running but failing/.test(await q('model-activity').innerText()));
		} else {
			check(`ok@${width}: the activity chart is no longer red (it polls every 2 s)`, Boolean(await wait(async () => !/Running but failing/.test(await q('model-activity').innerText()), 10000)));
		}
		check(`${want}@${width}: no horizontal overflow on Systems`, await noOverflow());
		await page.screenshot({ path: path.join(shots, `systems-${want}-${width}.png`) });
		await open('#/home', 'home-systems-row');
		await wait(async () => /Model/.test(await q('home-systems-row').innerText()), 20000); // the line shows a skeleton until the status arrives
		await page.waitForTimeout(600);
		const row = (await q('home-systems-row').innerText()).replace(/\s+/g, ' ');
		if (want === 'failing') {
			check(`failing@${width}: Home's Systems line says "Model running but failing" and what Margin is doing about it (C-172: retrying, then Down; the full flow is home-model-retry.mjs)`, /Model running but failing/.test(row) && /Retrying the chat model: try \d of 3|Down: the chat model did not come back/.test(await q('home-systems-attention').first().innerText()));
		} else {
			check(`ok@${width}: Home's Systems line is back to "Model running", no warning about the model`, /Model running/.test(row) && !/but failing/.test(row) && !/chat model/i.test(await q('home-systems-attention').allInnerTexts().then((t) => t.join(' '))));
		}
		check(`${want}@${width}: no horizontal overflow on Home`, await noOverflow());
		await page.screenshot({ path: path.join(shots, `home-${want}-${width}.png`) });
	};

	for (const width of WIDTHS) await verify(width, 'failing');

	// the fake starts answering (as after a restart): the store's next probe finds it, and every screen flips to green
	failing = false;
	for (const width of WIDTHS) await verify(width, 'ok');

	const health = await get('/api/model/health');
	check('the store route agrees: ok, with no error text', health.state === 'ok' && health.error === '');
	check(`the probe stayed gentle: ${completions.length} tiny completions in the whole run`, completions.length > 0 && completions.length <= 20);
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
