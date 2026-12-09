// A scheduled run that is STILL GOING looks like it: the History row says Running (not Failed), the run chat shows the steps so far and the
// same working indicator a normal chat has (no "did not finish"), and when the run ends the page changes by itself: the pill says Done and
// the chat holds the real answer, once. REAL Electron app, THROWAWAY store (:8231), page server (:8232), temp profile.
// The page is served from a copy of ui/apps/chat/dist with the store address rewritten (helpers/page.mjs).
// At 1440, 1024, 768 and 390: no horizontal overflow, the pill and the indicator show. Screenshots of the CHAT AREA go to assets/screenshots/run-live-*.png.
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
const dist = pageFor('http://127.0.0.1:8231');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-live-'));
const STORE = 'http://127.0.0.1:8231';
const UIPORT = 8232;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

// the page server: health and the build; everything else (llama-server's routes) is an empty answer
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8233', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));


const job = (await post('/api/schedule/create', { name: 'Email check every 2 hours', prompt: 'Check my mail and tell me what needs a reply.', schedule: 'every 2h', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const started = now - 40;
const RUN = String(started * 1000);
const recordFile = path.join(runsDir, `${RUN}.json`);
const STEP1 = { tool: 'sandbox_run', args: '{"command": "ls"}', ok: true, result: 'mail-summary.txt' };
const STEP2 = { tool: 'web_fetch', args: '{"url": "https://example.com"}', ok: true, result: 'Example Domain' };
const write = (extra) => fs.writeFileSync(recordFile, JSON.stringify({ job: job.id, started, status: 'running', trigger: 'manual', answer: '', error: '', steps: [STEP1], ...extra }));
fs.writeFileSync(path.join(runsDir, `${(started - 7200) * 1000}.json`), JSON.stringify({ job: job.id, started: started - 7200, finished: started - 7190, status: 'error', trigger: 'schedule', answer: '', error: 'the model repeated web_fetch three times in a row', steps: [] }));
write({});
const ANSWER = 'Two emails need a reply: the landlord and the dentist.';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const body = () => page.locator('body').innerText();
	const shot = async (name) => { const dirOut = process.env.SHOTS || path.join(os.tmpdir(), 'run-live-shots'); fs.mkdirSync(dirOut, { recursive: true }); await page.locator('main').first().screenshot({ path: path.join(dirOut, name) }).catch(() => page.screenshot({ path: path.join(dirOut, name) })); };
	const theme = (dark) => page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await page.waitForTimeout(4000);
	const goJob = async () => { await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, job.id); await page.getByTestId('history-run').first().waitFor({ timeout: 20000 }); };

	for (const width of [1440, 1024, 768, 390]) {
		await size(width, 900);
		await goJob();
		const first = page.getByTestId('history-run').first();
		const pills = await page.getByTestId('history-run-status').allInnerTexts();
		check(`1@${width}: History says Running for the run still going, Failed only for the old failed one`, pills.length === 2 && pills[0].trim() === 'Running' && pills[1].trim() === 'Failed');
		check(`1b@${width}: the Running pill has a pulsing green dot, the Failed one a red dot`, await page.getByTestId('history-run-status').evaluateAll((els) => els[0].querySelector('[data-state=working]') && els[1].querySelector('[data-state=down]') ? true : false));
		check(`1c@${width}: no horizontal overflow on the task page`, await noOverflow());
		if (width === 390) check('1d@390: a History row is at least 44px tall', (await first.boundingBox()).height >= 44);
		if (width === 1440) { await theme(true); await shot('run-live-history-dark.png'); }
		await first.click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		check(`2@${width}: the run chat shows the step so far and the working indicator, with no "did not finish"`, Boolean(await wait(async () => { const t = await body(); return t.includes('Working on it') && /sandbox_run|Ran sandbox|sandbox/i.test(t) && !t.includes('did not finish'); })));
		check(`2b@${width}: the chat has no horizontal overflow`, await noOverflow());
		if (width === 1440) { await shot('run-live-chat-running-dark.png'); await theme(false); await shot('run-live-chat-running-light.png'); await theme(true); }
		if (width === 390) await shot('run-live-chat-running-390.png');
	}

	// the run ends while the chat is open: the chat and the pills change by themselves
	await size(1440, 900);
	write({ status: 'ok', finished: now, steps: [STEP1, STEP2], answer: ANSWER });
	check('3: with no click, the chat now holds the real answer', Boolean(await wait(async () => (await body()).includes(ANSWER), 12000)));
	check('3b: the working indicator is gone and the answer appears once', !(await body()).includes('Working on it') && (await body()).split(ANSWER).length === 2);
	check('3c: the second step appeared too', /Used 2 tools/.test(await body()));
	await shot('run-live-chat-done-dark.png');
	const convs = await (await fetch(STORE + '/api/conversations')).json();
	check('3d: one run chat in the store, status ok', convs.filter((c) => c.scheduledRun).length === 1 && convs.find((c) => c.scheduledRun).scheduledRun.status === 'ok');
	await goJob();
	const done = await page.getByTestId('history-run-status').allInnerTexts();
	check('4: History now says Done and Failed (old run), no Running', done[0].trim() === 'Done' && !done.some((t) => t.trim() === 'Running'));
	await shot('run-live-history-done-dark.png');
} catch (error) {
	console.log('FAIL', error);
	if (process.env.DEBUG_PAGE) { const w = await app.firstWindow(); console.log('URL', w.url(), (await w.locator('body').innerText()).slice(0, 800)); }
	results.push(false);
} finally {
	await app.close().catch(() => {});
	store.kill();
	ui.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
