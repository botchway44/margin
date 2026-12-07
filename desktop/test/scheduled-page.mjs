// The Scheduled page in the REAL Electron app, against a THROWAWAY chat store (:8141) and this worktree's UI build, which must have been built
// with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8141 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: a temp profile, a temp
// store folder, a fake page server on :8142 that answers /health and serves dist, and the temp profile's own key store.
// Checks: /scheduled lists a seeded job as a card, the card opens the job, its history shows the runs, clicking a run opens the run as a chat
// (needs the store's POST /api/schedule/run-chat) with the instructions, "Ran on schedule" and the answer, with the Runs rail; no horizontal
// overflow at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-page-'));
const STORE = 'http://127.0.0.1:8141';
const UIPORT = 8142;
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
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8141', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8143', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a job and two kept runs (the second by hand, with Gmail steps), written the way the store writes them
const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const record = (started, trigger, answer, steps) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger, answer, error: '', steps }));
record(now - 7200, 'schedule', 'Nothing needs a reply.', []);
record(now - 600, 'manual', 'Two mails need a reply: the landlord and the bank.', [{ tool: 'gmail_search', ok: true }, { tool: 'gmail_read', ok: true }]);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		await size(width, 900);
		await page.evaluate(() => { location.hash = '#/scheduled'; location.reload(); });
		const card = page.getByTestId('scheduled-card').first();
		await card.waitFor({ timeout: 20000 });
		check(`1@${width}: the card shows the name, the instructions and the schedule in words`, (await card.innerText()).includes('Morning inbox') && (await card.innerText()).includes('Read my unread mail') && (await card.getByTestId('scheduled-schedule').innerText()) === 'At 08:52 AM and 06:52 PM, every day');
		check(`1b@${width}: an unapproved job says it waits for approval`, (await card.getByTestId('scheduled-status').innerText()).includes('Waiting for your approval'));
		const heading = await page.locator('h1').first().evaluate((e) => e.parentElement.getBoundingClientRect().width);
		check(`1d@${width}: the card takes the full width of the page column (>= 90% of the heading row)`, (await card.evaluate((e) => e.getBoundingClientRect().width)) >= heading * 0.9);
		check(`1e@${width}: the description is a short clamped line (3 lines at most), not the whole prompt`, await card.getByTestId('scheduled-description').evaluate((e) => e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight) * 3 + 1));
		check(`1f@${width}: an unapproved card offers Approve and Deny`, (await card.getByTestId('scheduled-approve').count()) === 1 && (await card.getByTestId('scheduled-deny').count()) === 1);
		check(`1c@${width}: no horizontal overflow on the list`, await noOverflow());

		await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, job.id);
		await page.getByTestId('history-run').first().waitFor({ timeout: 20000 });
		check(`2@${width}: the detail has the breadcrumb, two runs newest first (the manual one on top) and the instructions`, (await page.getByTestId('scheduled-breadcrumb').innerText()).includes('Morning inbox') && (await page.getByTestId('history-run').count()) === 2 && (await page.getByTestId('history-run').first().innerText()).includes('Manual') && (await page.getByTestId('job-info').innerText()).includes('Read my unread mail'));
		check(`2b@${width}: no horizontal overflow on the detail`, await noOverflow());
	}

	// long instructions are collapsed to about six lines beside Approve, with a toggle to read them all
	const longJob = (await post('/api/schedule/create', { name: 'Long task', prompt: Array.from({ length: 20 }, (_, i) => `Step ${i + 1}: look at the page and write down what changed.`).join('\n'), schedule: 'every 1d', report: 'always' })).job;
	for (const width of [1440, 390]) {
		await size(width, 900);
		await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, longJob.id);
		const text = page.getByTestId('job-instructions');
		await text.waitFor({ timeout: 20000 });
		const lineHeight = await text.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
		const collapsed = await text.evaluate((e) => e.getBoundingClientRect().height);
		check(`4@${width}: long instructions are collapsed to about 6 lines with a Show all toggle`, collapsed <= lineHeight * 6 + 1 && (await page.getByTestId('job-instructions-toggle').count()) === 1 && (await text.getAttribute('data-expanded')) === 'false');
		await page.getByTestId('job-instructions-toggle').click();
		check(`4b@${width}: Show all reveals every line (Step 20 is in the text and the box grew)`, (await text.evaluate((e) => e.getBoundingClientRect().height)) > collapsed * 2 && (await text.innerText()).includes('Step 20') && (await text.getAttribute('data-expanded')) === 'true');
		check(`4c@${width}: the toggle is a 44px tap target on touch widths`, width > 700 || (await page.getByTestId('job-instructions-toggle').evaluate((e) => e.getBoundingClientRect().height)) >= 44);
		check(`4d@${width}: Approve sits on the same page`, (await page.getByRole('button', { name: /Approve/ }).count()) >= 1 && (await noOverflow()));
	}

	// a run opens as a chat (the store's run-chat endpoint)
	await size(1440, 900);
	await page.evaluate((id) => { location.hash = `#/scheduled/${id}`; location.reload(); }, job.id);
	await page.getByTestId('history-run').first().click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	check('3: the run opened as a chat with the instructions, the label and the answer', await wait(async () => { const t = await page.locator('body').innerText(); return t.includes('Read my unread mail') && t.includes('Ran on schedule') && t.includes('Two mails need a reply'); }));
	await page.getByTestId('side-panel-toggle').click();
	await page.getByTestId('runs-tab').waitFor({ timeout: 10000 });
	await page.locator('[data-connector]').first().waitFor({ timeout: 10000 }).catch(() => {});
	check('3b: the Runs tab lists both runs, the open one marked, and shows Google as used', (await page.getByTestId('runs-tab-run').count()) === 2 && (await page.locator('[data-testid=runs-tab-run][data-current=true]').count()) === 1 && (await page.getByTestId('runs-tab-connectors').innerText()).includes('Google'));
	check('3c: the chat is not in Recents', (await page.getByTestId('runs-tab').count()) === 1 && !(await page.locator('aside').first().innerText()).includes('Read my unread mail'));
	check('3d: no horizontal overflow on the run chat at 1440', await noOverflow());
	await size(390, 800);
	check('3e: at 390 nothing overflows on the run chat', await noOverflow());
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
