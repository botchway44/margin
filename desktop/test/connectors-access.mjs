// The Access tab and the approval dialog in the REAL Electron app, against a THROWAWAY chat store (:8211) that has one extra made-up
// connector ("notes", test/support/store_with_notes.py) and this worktree's UI build, which must have been built with the throwaway
// store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8211 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp
// store folder, a static UI server on :8212.
// Checks: the tab is called Access and shows one section per connector the store lists (including "notes", which the app has never
// heard of); a connector that is not set up says so; ticking a "notes" account saves exactly that grant and voids the approval; the
// approval dialog lists the grant generically and the store accepts the app's signature over a fingerprint that includes it; the job
// page lists the access; no horizontal overflow, inside-the-screen fields and 44px tap rows at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connectors-access-'));
const STORE = 'http://127.0.0.1:8211';
const UIPORT = 8212;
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
const store = spawn('uv', ['run', '-q', 'python', path.join(dir, 'test/support/store_with_notes.py'), '--port', '8211', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8213', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const listed = (await (await fetch(STORE + '/api/connectors')).json()).connectors;
const job = (await post('/api/schedule/create', { name: 'Morning notes', prompt: 'Read my work notebook and tell me what is due.', schedule: '52 8 * * *', access: [{ connector: 'web' }, { connector: 'notes', accounts: ['work'] }] })).job;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const openJob = async (id) => { await page.evaluate((i) => { location.hash = `#/scheduled/${i}`; location.reload(); }, id); await page.getByTestId('detail-status').waitFor({ timeout: 20000 }); };
	let shown = null;
	const approveJob = async (id) => {
		await app.evaluate(() => { global.__shown = null; global.__desktop.scheduleJobs.setConfirm(async (info) => { global.__shown = info; return true; }); });
		const reply = await app.evaluate((_, i) => global.__desktop.scheduleJobs.run('approve', { id: i }), id);
		shown = await app.evaluate(() => global.__shown);
		return reply;
	};
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await size(1440, 900);

	check('0: the store lists the made-up connector after the built-in ones, with its accounts', listed.map((c) => c.id).join() === 'web,sandbox,signed_in_browser,google,memory,notes' && listed.at(-1).accounts.length === 2);

	// the approval dialog and signature for a connector the app has never heard of
	const approved = await approveJob(job.id);
	check('1a: the approval was accepted (the app signed a fingerprint that includes the notebook grant)', approved.ok === true && (await jobNow(job.id)).approved === true);
	check('1b: the dialog lists the grant by the store\'s label and says what it switches off', shown.detail.includes('  - Web (public sites)') && shown.detail.includes('  - Notebooks (read-only): work') && shown.detail.includes('It will not have: Sandbox machine'));

	// the Access tab
	await openJob(job.id);
	check('2a: the job page lists the access', Boolean(await wait(async () => (await page.getByTestId('scheduled-detail').innerText()).includes('Notebooks (read-only): work'))));
	await page.getByTestId('edit-job').click();
	await page.getByTestId('job-edit-dialog').waitFor();
	await page.getByTestId('tab-access').click();
	check('2b: the tab is called Access, not Reads', (await page.getByTestId('tab-access').innerText()) === 'Access' && (await page.getByTestId('tab-reads').count()) === 0);
	await page.getByTestId('access-tab').waitFor();
	const sections = await page.locator('[data-testid="access-connector"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-connector')));
	check('2c: one section per connector the store lists, in its order, including the fake one', sections.join() === 'web,sandbox,signed_in_browser,google,memory,notes');
	check('2d: a connector that is not set up says so and has no controls', (await page.locator('[data-connector="google"] [data-testid="access-setup"]').innerText()).length > 10 && (await page.locator('[data-connector="google"] [data-testid="access-account"]').count()) === 0);
	check('2e: the fake connector shows its own account lines and the "switches off" note', (await page.locator('[data-connector="notes"] [data-testid="access-account"]').count()) === 2 && (await page.locator('[data-connector="notes"]').innerText()).includes('Plain text notes') && (await page.locator('[data-connector="notes"] [data-testid="access-excludes"]').innerText()).includes('no Sandbox machine'));
	check('2f: the page has no Google wording of its own (only the store\'s label for that connector)', !(await page.getByTestId('access-tab').innerText()).includes('Google accounts it may read'));

	await page.locator('[data-connector="notes"] [data-testid="access-account"]').first().click(); // Home
	await page.getByTestId('edit-save').click();
	await page.getByTestId('job-edit-dialog').waitFor({ state: 'detached', timeout: 10000 });
	const saved = await jobNow(job.id);
	check('3a: saving stored exactly the ticked accounts', JSON.stringify(saved.access.find((g) => g.connector === 'notes')) === JSON.stringify({ connector: 'notes', accounts: ['home', 'work'] }));
	check('3b: more access voids the approval', saved.approved === false);
	check('3c@1440: no horizontal overflow', await noOverflow());

	// phone
	await size(390, 800);
	await openJob(job.id);
	await page.getByTestId('edit-job').click();
	await page.getByTestId('job-edit-dialog').waitFor();
	await page.getByTestId('tab-access').click();
	await page.getByTestId('access-tab').waitFor();
	check('4a@390: no horizontal overflow with the Access tab open', await noOverflow());
	const rows = await page.locator('[data-testid="access-connector"] label').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { h: r.height, inside: r.left >= 0 && r.right <= window.innerWidth + 1 }; }));
	check('4b@390: every account and toggle row is at least 44px tall and inside the screen', rows.length >= 6 && rows.every((r) => r.h >= 44 && r.inside));
	check('4c@390: the section stack is one column (each section as wide as the others)', await page.locator('[data-testid="access-connector"]').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().width))).size === 1));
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
