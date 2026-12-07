// Editing a scheduled task in the REAL Electron app, against a THROWAWAY chat store (:8201) and this worktree's UI build, which must
// have been built with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8201 npm run build)
// (build from a worktree; never into the main checkout's dist). The live store (:8124), llama-server (:8123) and
// ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder, a fake page server on :8202.
// Checks: an approved job is edited from its page (prompt and schedule) -> it saves, the stored text changed, the job is
// "Waiting for your approval" with Approve and Deny; only the report setting changed -> still approved; the card's menu opens the
// dialog (?edit=1); Escape with unsaved changes asks first; the dialog tells about re-approval before saving; a bad schedule
// shows its error inline; no horizontal overflow and reachable fields at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-edit-'));
const STORE = 'http://127.0.0.1:8201';
const UIPORT = 8202;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const jobNow = async (id) => ((await (await fetch(STORE + '/api/schedule')).json()).jobs).find((j) => j.id === id);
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8201', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8203', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8 * * *', report: 'always' })).job;
const other = (await post('/api/schedule/create', { name: 'Weekly note', prompt: 'Write me a short note.', schedule: '0 9 * * 1' })).job;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const inMain = (fn, arg) => app.evaluate(fn, arg);
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const openJob = async (id, query = '') => { await page.evaluate(([i, q]) => { location.hash = `#/scheduled/${i}${q}`; location.reload(); }, [id, query]); await page.getByTestId('detail-status').waitFor({ timeout: 20000 }); };
	const approveJob = async (id) => {
		await inMain(() => { global.__desktop.scheduleJobs.setConfirm(async () => true); });
		return inMain((_, i) => global.__desktop.scheduleJobs.run('approve', { id: i }), id);
	};
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await size(1440, 900);

	const approved = await approveJob(job.id);
	check('0: the seeded job is approved with a next run', approved.ok === true && (await jobNow(job.id)).approved === true);

	// 1. edit prompt and schedule
	await openJob(job.id);
	await page.getByTestId('edit-job').click();
	await page.getByTestId('job-edit-dialog').waitFor();
	check('1a@1440: the dialog opens on Instructions with the full prompt and a character count', (await page.getByTestId('edit-prompt').inputValue()).startsWith('Read my unread mail') && (await page.getByTestId('edit-prompt-count').innerText()).includes('/ 4000'));
	check('1b: Save is off until something changes', await page.getByTestId('edit-save').isDisabled());
	await page.getByTestId('edit-prompt').fill('Read my unread mail twice a day and list what needs a reply.');
	check('1c: before saving, the dialog says plainly that the task will be approved again', (await page.getByTestId('edit-reapprove-note').innerText()).includes('you will approve this task again before it runs'));
	await page.getByTestId('tab-schedule').click();
	check('1d: the Schedule tab shows the current schedule in words and the next run', (await page.getByTestId('edit-schedule-preview').innerText()).includes('08:52 AM') && (await page.getByTestId('edit-next-run').count()) === 1);
	await page.getByTestId('edit-preset').selectOption('hours');
	await page.getByTestId('edit-every').fill('2');
	check('1e: the preview reads "Every 2 hours"', (await page.getByTestId('edit-schedule-preview').innerText()).includes('Every 2 hours'));
	await page.getByTestId('edit-preset').selectOption('minutes');
	await page.getByTestId('edit-every').fill('2');
	check('1f: a schedule the store refuses shows its error inline and blocks Save', (await page.getByTestId('edit-schedule-error').innerText()).includes('more often than every 5 minutes') && (await page.getByTestId('edit-save').isDisabled()));
	await page.getByTestId('edit-every').fill('3');
	await page.getByTestId('edit-preset').selectOption('weekdays');
	await page.getByTestId('edit-time').fill('07:30');
	check('1g: weekdays at 07:30 reads in words', (await page.getByTestId('edit-schedule-preview').innerText()).includes('07:30 AM'));
	await page.getByTestId('tab-reads').click();
	check('1h: the Reads tab says what the signed-in browser allows', (await page.getByTestId('job-edit-dialog').innerText()).includes('signed-in browser'));
	await page.getByTestId('edit-save').click();
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	const edited = await jobNow(job.id);
	check('1i: the store holds the new prompt and schedule', edited.prompt.startsWith('Read my unread mail twice') && edited.schedule === '30 7 * * 1-5');
	check('1j: the job is no longer approved (it must be approved again)', edited.approved === false);
	await wait(async () => (await page.getByTestId('detail-status').innerText()).includes('Waiting for your approval'));
	check('1k: the page says Waiting for your approval with Approve and Deny visible', (await page.getByTestId('detail-status').innerText()).includes('Waiting for your approval') && (await page.getByTestId('detail-approve').isVisible()) && (await page.getByTestId('detail-deny').isVisible()));
	check('1l@1440: no horizontal overflow', await noOverflow());

	// 2. only the report setting: still approved
	await approveJob(job.id);
	await openJob(job.id);
	await page.getByTestId('edit-job').click();
	await page.getByTestId('tab-updates').click();
	await page.getByTestId('edit-report').selectOption('never');
	check('2a: a report-only change says the task stays approved and does not ask for a new approval', (await page.getByTestId('edit-settings-note').innerText()).includes('stays approved') && (await page.getByTestId('edit-reapprove-note').count()) === 0);
	await page.getByTestId('edit-save').click();
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	const quiet = await jobNow(job.id);
	check('2b: the report setting changed and the job is still approved', quiet.report === 'never' && quiet.approved === true);

	// 3. Escape with unsaved changes asks first
	await page.getByTestId('edit-job').click();
	await page.getByTestId('edit-prompt').fill('Something else entirely.');
	await page.keyboard.press('Escape');
	check('3a: Escape with unsaved changes asks before closing', (await page.getByTestId('edit-discard-confirm').count()) === 1);
	await page.getByText('Discard', { exact: true }).click();
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	check('3b: discarding saved nothing', (await jobNow(job.id)).prompt.startsWith('Read my unread mail twice'));
	await page.getByTestId('edit-job').click();
	await page.keyboard.press('Escape');
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	check('3c: Escape with no changes closes at once', (await page.getByTestId('edit-discard-confirm').count()) === 0);

	// 4. from the card's menu
	await page.evaluate(() => { location.hash = '#/scheduled'; location.reload(); });
	const card = page.locator(`[data-job="${other.id}"]`);
	await card.waitFor({ timeout: 20000 });
	await card.getByTestId('scheduled-menu').click();
	await page.getByTestId('scheduled-edit').click();
	await page.getByTestId('job-edit-dialog').waitFor({ timeout: 20000 });
	check('4: Edit on the card menu opens that job with the dialog open', (await page.getByTestId('edit-prompt').inputValue()) === 'Write me a short note.' && page.url().includes(other.id));

	// 5. phone
	await page.keyboard.press('Escape');
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	await size(390, 800);
	await openJob(job.id);
	check('5a@390: the job page has no horizontal overflow', await noOverflow());
	await page.getByTestId('edit-job').click();
	await page.getByTestId('job-edit-dialog').waitFor();
	const fits = async (testid) => page.getByTestId(testid).evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1 && r.width > 0; });
	check('5b@390: no overflow with the dialog open', await noOverflow());
	let ok = await fits('edit-name') && await fits('edit-prompt');
	for (const [tabId, field] of [['tab-schedule', 'edit-preset'], ['tab-reads', 'edit-signed-in'], ['tab-updates', 'edit-report']]) {
		await page.getByTestId(tabId).click();
		await page.getByTestId(field).scrollIntoViewIfNeeded();
		ok = ok && (await fits(field));
	}
	check('5c@390: the name and every tab\'s field sit inside the screen', ok);
	const tall = await page.getByTestId('edit-save').evaluate((e) => e.getBoundingClientRect().height);
	check('5d@390: Save is at least 44px tall and visible', tall >= 44 && (await page.getByTestId('edit-save').isVisible()));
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
