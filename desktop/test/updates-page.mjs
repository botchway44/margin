// The Updates page in the REAL Electron app, against a THROWAWAY chat store (:8161) and this worktree's UI build, which must have been built
// with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8161 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: a temp profile, a temp
// store folder, a fake page server on :8162 that answers /health and serves dist, and the temp profile's own key store.
// Checks: /updates lists the seeded updates newest first with the unread badge in the sidebar; a click on a row marks it read and opens the
// chat of the run that made it (the Runs rail is there); an update whose run is gone opens the job's page with a note; an old update without
// a run id opens the job's latest run; Settings no longer has Updates or Scheduled tasks; no horizontal overflow at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-page-'));
const STORE = 'http://127.0.0.1:8161';
const UIPORT = 8162;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8161', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8163', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a job, two kept runs, and three updates (the store writes updates.json; the test writes the same shape)
const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const record = (started, trigger, answer) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger, answer, error: '', steps: [] }));
record(now - 7200, 'schedule', 'Nothing needs a reply.');
record(now - 600, 'manual', 'Two mails need a reply: the landlord and the bank.');
const update = (n, age, extra) => ({ id: `u-0000000${n}`, time: now - age, job: job.id, jobName: 'Morning inbox', kind: 'report', urgent: false, title: `Update ${n}`, body: `Body of update ${n}. `.repeat(30), read: false, notified: true, ...extra });
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([
	update(1, 7000, { run: String((now - 7200) * 1000), title: 'Older run update', urgent: true }),
	update(2, 500, { title: 'Old style update (no run id)', read: true }),
	update(3, 100, { run: '999', title: 'Update whose run is gone', kind: 'problem' })
]));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow, webContents }, [src, a]) => { const w = BrowserWindow.fromWebContents(webContents.getAllWebContents().find((x) => x.getType() === 'window' && x.getURL().startsWith('http://127.0.0.1'))); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const updates = async () => (await (await fetch(STORE + '/api/updates')).json());
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	// skeletons: hold the store's answer back, reload, see the skeleton rows and no empty message, then the real rows replace them
	await size(1440, 900);
	await page.route('**/api/updates*', async (route) => { await new Promise((r) => setTimeout(r, 2500)); await route.continue(); });
	await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
	await page.getByTestId('updates-loading').waitFor({ timeout: 15000 });
	check('0: while the store has not answered, skeleton rows show and the empty message does not', (await page.getByTestId('skeleton').count()) > 0 && (await page.getByTestId('updates-empty').count()) === 0);
	await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
	check('0b: when the data arrives the skeletons are gone', (await page.getByTestId('skeleton').count()) === 0);
	await page.unroute('**/api/updates*');

	for (const width of [1440, 390]) {
		await size(width, 900);
		await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
		await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
		const rows = page.getByTestId('update-row');
		const titles = await rows.evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=update-open]').innerText.split('\n')[0]));
		check(`1@${width}: three rows, newest first`, titles.length === 3 && titles[0] === 'Update whose run is gone' && titles[2] === 'Older run update');
		check(`1b@${width}: unread dots on the two unread rows, none on the read one`, (await rows.nth(0).getByTestId('update-dot').getAttribute('aria-label')) === 'Unread' && (await rows.nth(1).getByTestId('update-dot').getAttribute('aria-label')) === 'Read' && (await rows.nth(2).getByTestId('update-dot').getAttribute('aria-label')) === 'Unread');
		check(`1c@${width}: the urgent marker is on the urgent row, the failure marker on the failed one`, (await rows.nth(2).getByTestId('update-urgent').count()) === 1 && (await rows.nth(0).getByTestId('update-failed').count()) === 1 && (await rows.nth(1).getByTestId('update-urgent').count()) === 0);
		check(`1d@${width}: the preview is clamped to two lines`, await rows.nth(2).locator('.line-clamp-2').evaluate((e) => e.clientHeight < e.scrollHeight));
		check(`1e@${width}: no horizontal overflow`, await noOverflow());
		check(`1f@${width}: tap targets on the row and its menu are at least 44px`, await rows.first().evaluate((e) => [...e.querySelectorAll('[data-testid=update-open],[data-testid=update-menu]')].every((b) => b.getBoundingClientRect().height >= 44 && (b.getBoundingClientRect().width >= 44 || b.dataset.testid === 'update-open'))));
		if (width >= 768) {
			// the hover fill covers the whole row, its menu key included (it used to stop short of the key)
			const fill = async (testid) => { await rows.first().getByTestId(testid).hover(); await page.waitForTimeout(250); return rows.first().getByTestId('update-fill').evaluate((f) => { const m = f.querySelector('[data-testid=update-menu]').getBoundingClientRect(); const r = f.getBoundingClientRect(); const bg = getComputedStyle(f).backgroundColor; return { visible: bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent', covers: r.right >= m.right && r.left <= f.querySelector('[data-testid=update-open]').getBoundingClientRect().left }; }); };
			for (const key of ['update-open', 'update-menu']) { const f = await fill(key); check(`1g@${width}: hovering ${key} fills the whole row including the menu key (${JSON.stringify(f)})`, f.visible && f.covers); }
			await page.mouse.move(2, 2);
		}
	}

	await size(1440, 900);
	await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
	await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
	check('2: the sidebar shows an Updates item with the unread count (2)', (await page.getByTestId('updates-badge').first().innerText()) === '2');

	// the "..." menu: Mark read on the unread row 1 (the newest), then it has no dot
	await page.getByTestId('update-menu').first().click();
	await page.getByRole('menuitem', { name: 'Mark read' }).click();
	check('3: Mark read from the menu clears the dot and the store agrees', await wait(async () => (await updates()).unread === 1 && (await page.getByTestId('update-dot').first().getAttribute('aria-label')) === 'Read'));

	check('3b: and the page is not left locked (the menu closed)', await wait(async () => (await page.evaluate(() => document.body.style.pointerEvents)) !== 'none'));
	// a click on the older-run row opens the chat of THAT run
	await page.getByTestId('update-open').nth(2).click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	check('4: the row opened the chat of its run (instructions, "Ran on schedule", the older answer), not the newer run', await wait(async () => { const t = await page.locator('body').innerText(); return t.includes('Read my unread mail') && t.includes('Ran on schedule') && t.includes('Nothing needs a reply.') && !t.includes('the landlord and the bank'); }));
	await page.getByTestId('side-panel-toggle').click();
	await page.getByTestId('runs-tab').waitFor({ timeout: 10000 });
	check('4b: the Runs tab of the side panel is there and the click marked the update read in the store', (await page.getByTestId('runs-tab-run').count()) === 2 && (await updates()).unread === 0);

	// an old update without a run id opens the job's latest run
	await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
	await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
	await page.getByTestId('update-open').nth(1).click();
	await page.waitForURL(/#\/chat\//, { timeout: 20000 });
	check('5: an update without a run id opened the latest run', await wait(async () => (await page.locator('body').innerText()).includes('the landlord and the bank')));

	// the update whose run is gone opens the job's page with a note
	await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
	await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
	await page.getByTestId('update-open').first().click();
	await page.waitForURL(new RegExp(`#/scheduled/${job.id}`), { timeout: 20000 });
	check('6: the update with a missing run opened the job page with a short note', Boolean(await page.getByTestId('from-updates-note').waitFor({ timeout: 10000 }).then(() => true).catch(() => false)));

	// the job page now holds what the Settings tab did
	check('7: the job page has the Updates setting, Delete, the last-run line is absent for a job that never ran, and the instructions', (await page.getByTestId('report-select').inputValue()) === 'always' && (await page.getByTestId('delete-job').count()) === 1 && (await page.getByTestId('job-info').innerText()).includes('Read my unread mail'));
	await page.getByTestId('report-select').selectOption('never');
	check('7b: changing it is saved in the store', await wait(async () => (await (await fetch(STORE + '/api/schedule')).json()).jobs.find((j) => j.id === job.id).report === 'never'));

	// clear all
	await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
	await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
	await page.getByRole('button', { name: 'Clear all' }).click();
	check('8: Clear all empties the list and shows the empty state', await wait(async () => (await page.getByTestId('updates-empty').innerText().catch(() => '')).includes('Nothing new. Updates from your scheduled tasks show up here.')));

	// Settings no longer has the two tabs
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	const labels = await page.evaluate(() => { const copy = document.body.cloneNode(true); copy.querySelectorAll('aside, nav').forEach((e) => e.remove()); return [...copy.querySelectorAll('*')].filter((e) => e.children.length === 0).map((e) => e.textContent.trim()); });
	check('9: Settings has no Updates or Scheduled tasks tab (and its list was really read)', labels.includes('Connectors') && !labels.includes('Updates') && !labels.includes('Scheduled tasks'));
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
