// The default principles, end to end in the REAL Electron app against a THROWAWAY store (:8241), page server (:8242, it is also
// the FAKE model: it answers /v1/chat/completions and RECORDS every request) and a temp profile. The window is kept off every
// display (desktop/test-mode.js via MARGIN_TEST_OFFSCREEN). The UI must be built with the throwaway store:
//   (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8241 npm run build)
// For each width (1440, 390):
//   1. Settings shows "Default: ... (used until you write your own)" and NO "Use the default" button while the field is empty
//   2. a chat's first request's system message starts with the default, equal to what the store serves (one source), once; other
//      notes (connected sources) may follow it
//   3. after saving the person's own system message, a NEW chat's request carries ONLY theirs (the default is not added)
//   4. "Use the default" clears the field again (button gone) and the next new chat sends the default once more
// No horizontal overflow; the reset button is at least 44px tall on the phone.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8241');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'principles-e2e-'));
const STORE = 'http://127.0.0.1:8241';
const UI = 'http://127.0.0.1:8242';
const MINE = 'Answer only in French.';
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const requests = []; // what the fake model was sent
const seen = []; // every POST path the page made (debug)
const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;
	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	if (req.method === 'POST') seen.push(pathname);
	if (req.method === 'POST' && pathname === '/v1/chat/completions') {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			requests.push(JSON.parse(body).messages);
			res.writeHead(200, { 'content-type': 'text/event-stream' });
			res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Noted.' } }] })}\n\n`);
			res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
			res.end('data: [DONE]\n\n');
		});
		return;
	}
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(8242, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8241', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8243', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));
const DEFAULT = (await (await fetch(STORE + '/api/defaults')).json()).principles;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const field = () => page.locator('#systemMessage, textarea[name=systemMessage]').first();
	const openSettings = async () => { await page.evaluate(() => { location.hash = '#/settings'; location.reload(); }); await field().waitFor({ timeout: 25000 }); await page.waitForTimeout(800); };
	const save = async () => { await field().blur(); await page.getByRole('button', { name: /^save/i }).first().click(); await page.waitForTimeout(800); };
	const ask = async (text) => { // a new chat, one message; returns the system text the fake model was sent
		const before = requests.length;
		await page.evaluate(() => { location.hash = '#/'; location.reload(); });
		const box = page.getByRole('textbox');
		await box.waitFor({ timeout: 25000 });
		await box.click();
		await box.fill(text);
		await page.locator('button[type=submit]').click();
		await wait(() => requests.length > before);
		const sent = requests[requests.length - 1] ?? [];
		const flat = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? '').join('') : JSON.stringify(c));
		if (process.env.DEBUG_E2E) console.log('        sent', requests.length - before, 'request(s):', JSON.stringify(sent).slice(0, 400), 'paths:', seen.join(','));
		return { system: sent.filter((m) => m.role === 'system').map((m) => flat(m.content)), count: requests.length - before };
	};
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	check('0: the store serves a default of under 90 words, with the safety sentence', DEFAULT && DEFAULT.split(/\s+/).length < 90 && /never your permissions/.test(DEFAULT));

	for (const width of [1440, 390]) {
		await size(width, 900);
		const tag = `@${width}`;

		await openSettings();
		const line = page.getByTestId('default-principles-line');
		check(`1${tag}: Settings says the default is used until the person writes their own`, (await line.count()) === 1 && /^Default: Think about the whole/.test(await line.innerText()) && /used until you write your own/.test(await line.innerText()));
		check(`1b${tag}: no "Use the default" button while the field is empty`, (await page.getByTestId('default-principles-reset').count()) === 0 && (await field().inputValue()) === '');
		check(`1c${tag}: no horizontal overflow in Settings`, await noOverflow());

		const first = await ask(`rename the Answer button label to Reply (${width})`);
		check(`2${tag}: the first request's system message starts with the store's default, once (other notes may follow)`, first.system.length === 1 && first.system[0].startsWith(DEFAULT) && first.system[0].split(DEFAULT).length === 2);

		await openSettings();
		await field().fill(MINE);
		await save();
		check(`3${tag}: the person's own system message is saved and the reset button appears`, (await field().inputValue()) === MINE && (await page.getByTestId('default-principles-reset').count()) === 1);
		if (width === 390) check('3b@390: the reset button is at least 44px tall', await page.getByTestId('default-principles-reset').evaluate((e) => e.getBoundingClientRect().height >= 44));
		const own = await ask(`hello again (${width})`);
		check(`3c${tag}: a new chat sends the person's own system message and NOT the default`, own.system.length === 1 && own.system[0].endsWith(MINE) && !own.system[0].includes('never your permissions') && !own.system[0].includes(DEFAULT.slice(0, 40)));

		await openSettings();
		await page.getByTestId('default-principles-reset').click();
		await save();
		check(`4${tag}: "Use the default" empties the field and the button goes`, (await field().inputValue()) === '' && (await page.getByTestId('default-principles-reset').count()) === 0);
		const back = await ask(`and once more (${width})`);
		check(`4b${tag}: the next new chat sends the default again, once`, back.system.length === 1 && back.system[0].startsWith(DEFAULT) && back.system[0].split(DEFAULT).length === 2);
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close().catch(() => {});
	const stopped = new Promise((r) => store.once('exit', r));
	store.kill();
	await Promise.race([stopped, new Promise((r) => setTimeout(r, 8000))]);
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
