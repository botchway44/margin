// Row hover padding (Home rows and the side panel's Runs tab rows), in the REAL Electron app, against a THROWAWAY chat store (:8191) and this worktree's UI build,
// which must have been built with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8191 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder and
// prefs file, a fake page server on :8192 that answers /health and serves dist.
// Checks:
//   - hovering a Home job row (1440 and 390) and a Runs tab row (1440): the fill (the button) has >= 8px between its edge and the first and last child
//   - the job chip stays inside the panel; no horizontal overflow
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hover-panel-'));
const STORE = 'http://127.0.0.1:8191';
const UIPORT = 8192;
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
const prefsFile = path.join(tmp, 'prefs.json');
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8191', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', prefsFile, '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8193', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a job with a long name (the header chip must truncate) and two kept runs, written the way the store writes them
const job = (await post('/api/schedule/create', { name: 'Email check every weekday morning before standup', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const record = (started, trigger, answer) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger, answer, error: '', steps: [] }));
record(now - 7200, 'schedule', 'Nothing needs a reply.');
record(now - 600, 'manual', 'Two mails need a reply.');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const go = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.waitForLoadState('load'); await page.waitForTimeout(1500); };
	// the gap between a row's fill (the button) and its first and last child, in px
	const gaps = (locator) => locator.evaluate((btn) => { const b = btn.getBoundingClientRect(); const kids = [...btn.children]; const first = kids[0].getBoundingClientRect(); const last = kids[kids.length - 1].getBoundingClientRect(); return { left: Math.round(first.left - b.left), right: Math.round(b.right - last.right), height: Math.round(b.height) }; });
	const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

	// -- Home
	for (const [w, h] of [[1440, 900], [390, 800]]) {
		await size(w, h);
		await go('#/home');
		const fold = page.getByTestId('home-fold-scheduled');
		await fold.waitFor({ timeout: 20000 });
		if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
		const row = page.locator('[data-testid=job-row] [data-testid=row-open]').first();
		await row.waitFor({ timeout: 20000 });
		await row.scrollIntoViewIfNeeded();
		await row.hover();
		const g = await gaps(row);
		check(`home@${w}: hovered Scheduled task row has >= 8px each side (left ${g.left}, right ${g.right}) and is >= 44px tall (${g.height})`, g.left >= 8 && g.right >= 8 && g.height >= 44);
		check(`home@${w}: no horizontal overflow`, await noOverflow());
	}

	// -- Runs tab of the side panel (the panel itself is covered by runs-tab.mjs): its rows hover with the same room
	for (const [w, h] of [[1440, 900]]) {
		await size(w, h);
		await go(`#/scheduled/${job.id}`);
		await page.getByTestId('history-run').first().click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		await page.getByTestId('side-panel-toggle').click();
		await page.getByTestId('runs-tab-run').first().waitFor({ timeout: 10000 });
		const run = page.getByTestId('runs-tab-run').first();
		await run.hover();
		const g = await gaps(run);
		check(`runs@${w}: hovered Runs row has >= 8px each side (left ${g.left}, right ${g.right}) and is >= 44px tall (${g.height})`, g.left >= 8 && g.right >= 8 && g.height >= 44);
		const chip = await page.getByTestId('runs-tab-job').boundingBox();
		const panel = await page.getByTestId('side-panel').boundingBox();
		check(`runs@${w}: the job chip stays inside the panel`, chip.x >= panel.x && chip.x + chip.width <= panel.x + panel.width + 0.5);
		check(`runs@${w}: no horizontal overflow`, await noOverflow());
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
