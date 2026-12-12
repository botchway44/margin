// C-310: "Learn from my chats" runs once a day when the model is idle, not at 03:00. The REAL Electron app, off-screen, against a THROWAWAY store (:18951, its whole data folder is a temp
// folder) and this worktree's UI build. The live store (:8124), llama-server (:8123) and ~/.margin are never touched; no model runs.
// STATE, not page text where there is a state: the stored schedule is "when idle" (read from the store's list), the job page says so in words, an unapproved job waits for approval, an approved
// job that is due says "Next run when the model is idle", the edit dialog offers "Once a day, when idle" with no time box, and at 1440, 1024, 768 and 390 in light and dark there is no horizontal overflow.
// With SHOTS=<folder> it saves a screenshot of each state.
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { navKind, navOk } from './helpers/nav.mjs';
import { setViewport } from './helpers/window.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:18951';
const UIPORT = 18952;
const UI = `http://127.0.0.1:${UIPORT}`;
const JOB = 'j-c0150d8e';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-idle-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '18951', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:18953', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore', env: { ...process.env, MARGIN_DATA_DIR: tmp } });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_DATA_DIR: tmp } });
try {
	const page = await app.firstWindow();
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const go = async (h) => { await page.evaluate((x) => { location.hash = x; location.reload(); }, h); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	const stored = await wait(async () => { const body = await fetch(STORE + '/api/schedule').then((r) => r.json()).catch(() => null); return body?.jobs?.find((j) => j.id === JOB) ?? null; });
	check('0: the store made the built-in job with the schedule "when idle", unapproved', stored?.schedule === 'when idle' && stored.approved === false);

	for (const scheme of ['light', 'dark']) {
		await page.emulateMedia({ colorScheme: scheme });
		for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
			await setViewport(app, page, width, height, 500);
			const at = `@${width} ${scheme}`;
			const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}-${scheme}.png`) }); };

			await go(`#/scheduled/${JOB}`);
			await page.getByTestId('detail-schedule').waitFor({ timeout: 30000 });
			check(`1${at}: the job page says "Once a day, when the model is idle", waits for approval, no overflow, the right nav`, (await page.getByTestId('detail-schedule').innerText()) === 'Once a day, when the model is idle' && (await page.getByTestId('detail-status').innerText()) === 'Waiting for your approval' && (await noOverflow()) && navOk(await navKind(page), width));
			await shot('job-unapproved');

			await page.route('**/api/schedule', async (route) => { // the same list with the job approved and due: only to see what the person sees after approving
				const body = await (await route.fetch()).json();
				body.jobs = body.jobs.map((j) => (j.id === JOB ? { ...j, approved: true, enabled: true, nextRun: Date.now() / 1000 - 60 } : j));
				await route.fulfill({ json: body });
			});
			await go(`#/scheduled/${JOB}`);
			check(`2${at}: an approved job that is due says "Next run when the model is idle", no overflow`, (await wait(async () => (await page.getByTestId('detail-status').innerText().catch(() => '')) === 'Next run when the model is idle')) !== null && (await noOverflow()));
			await shot('job-approved');
			await page.unroute('**/api/schedule');

			await go(`#/scheduled/${JOB}`);
			await page.getByTestId('edit-job').click();
			await page.getByTestId('job-edit-dialog').waitFor();
			await page.getByTestId('tab-schedule').click();
			check(`3${at}: the edit dialog shows "Once a day, when idle" with no time box, no overflow`, (await page.getByTestId('edit-preset').inputValue()) === 'idle' && (await page.getByTestId('edit-time').count()) === 0 && (await noOverflow()));
			await shot('job-edit');
			await page.keyboard.press('Escape');
			await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
		}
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
console.log(`${results.filter(Boolean).length}/${results.length}`);
process.exit(results.every(Boolean) ? 0 : 1);
