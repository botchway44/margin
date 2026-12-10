// "Needs you" on Home, end to end, in the REAL Electron app against a THROWAWAY store (:8231), page server (:8232), fake model (:8233) and temp profile.
// The window is kept off every display (MARGIN_TEST_OFFSCREEN via the shared launcher). The page is a copy of ui/apps/chat/dist pointed at the throwaway store (helpers/page.mjs).
// Urgent updates are seeded in the store's own file shape (schedule/updates.json). For each width (1440, 1024, 768, 390):
// the greeting says "N urgent" first -> the row shows 3 cards with the total and "+N more" -> Done removes the card, the total drops, and it is still gone after a reload
// and in the store -> Later hides it (and a card whose Later time has passed shows again) -> "+N more" opens /updates?needs=1 -> no horizontal overflow, 44px targets on touch widths.
// SHOTS=<dir> writes needs-you-<width>.png (1440 and 390).
import { electron } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = pageFor('http://127.0.0.1:8231');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'needs-e2e-'));
const STORE = 'http://127.0.0.1:8231';
const UI = 'http://127.0.0.1:8232';
const MODEL = 8233;
const sched = path.join(tmp, 'schedule');
const results = [];
const check = (n, ok) => (results.push(Boolean(ok)), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 25000) => { for (let t = 0; t < ms; t += 200) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 200)); } return null; };
const get = async (p) => (await fetch(STORE + p)).json();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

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
await new Promise((r) => ui.listen(8232, '127.0.0.1', r));
const model = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(req.method === 'GET' ? JSON.stringify([{ id: 0, is_processing: false }]) : JSON.stringify({ choices: [{ message: { content: 'ok' } }] })); });
await new Promise((r) => model.listen(MODEL, '127.0.0.1', r));

const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', sched, '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', `http://127.0.0.1:${MODEL}`, '--allow-origin', UI], { cwd: storeDir, stdio: process.env.STORE_LOG ? ['ignore', fs.openSync(process.env.STORE_LOG, 'a'), fs.openSync(process.env.STORE_LOG, 'a')] : 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const now = Math.floor(Date.now() / 1000);
const TITLES = ['Bank: second payment failed', 'Insurance: phone and email on file', 'Overdraft notice', 'Card was declined', 'Lease renewal needs a signature'];
const seed = (count, extra = []) => {
	const urgent = TITLES.slice(0, count).map((title, i) => ({ id: `u-aaaa000${i}`, time: now - 600 * (count - i), job: 'j-seed0001', jobName: 'Mail watch', run: '1', kind: 'alert', urgent: true, title, body: `${title}. Take a look today.`, read: false, notified: true }));
	fs.writeFileSync(path.join(sched, 'updates.json'), JSON.stringify([...extra, ...urgent]));
};
fs.mkdirSync(sched, { recursive: true });
seed(5);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const q = (id) => page.getByTestId(id);
	const goHome = async () => { await page.evaluate(() => { location.hash = '#/home'; location.reload(); }); await q('home-header').waitFor({ timeout: 25000 }); await page.waitForFunction(() => !document.querySelector('[data-testid=home-brief] .animate-pulse'), null, { timeout: 25000 }); };
	const total = async () => (await get('/api/updates/needs?limit=3')).total;
	page.on('pageerror', (e) => process.env.DEBUG_PAGE && console.log('PAGEERR', String(e).slice(0, 300)));
	if (process.env.DEBUG_PAGE) page.on('requestfailed', (r) => console.log('REQFAIL', r.url(), r.failure()?.errorText));
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 1024, 768, 390]) {
		const touch = width < 768;
		seed(5);
		await size(width, 900);
		await goHome();
		check(`1@${width}: the store says 5 are waiting`, (await total()) === 5);
		check(`1b@${width}: the Needs you row shows 3 cards with the total 5`, Boolean(await wait(async () => (await q('needs-card').count()) === 3, 8000)) && (await q('needs-total').innerText()).trim() === '5');
		check(`1c@${width}: the greeting says "5 urgent" first`, /^\s*5 urgent/.test(await q('home-brief').innerText()) && (await q('brief-needs').count()) === 1);
		check(`1d@${width}: "+2 more" is there`, (await q('needs-more').innerText()).trim() === '+2 more');
		check(`1e@${width}: no horizontal overflow`, await noOverflow());
		if (touch) {
			const sizes = await page.evaluate(() => ['needs-open', 'needs-done', 'needs-later', 'needs-more'].map((id) => { const r = document.querySelector(`[data-testid=${id}]`).getBoundingClientRect(); return [r.width, r.height]; }));
			check(`1f@${width}: Open, Done, Later and "+N more" are at least 44px both ways (${sizes.map((s) => s.map(Math.round).join('x')).join(', ')})`, sizes.every(([w, h]) => w >= 44 && h >= 44));
		}
		if (process.env.SHOTS && (width === 1440 || width === 390)) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.SHOTS, `needs-you-${width}.png`) }); }

		// 2. Done removes the card, survives a reload, and is saved in the store
		const firstId = (await get('/api/updates/needs?limit=3')).items[0].id;
		await q('needs-done').first().click();
		check(`2@${width}: Done: the store has 4 left and the card for it is gone`, Boolean(await wait(async () => (await total()) === 4 && (await page.locator(`#needs-${firstId}`).count()) === 0)));
		await goHome();
		check(`2b@${width}: after a reload the row shows 3 cards, total 4, "+1 more", "4 urgent", and that card stays gone`, (await q('needs-card').count()) === 3 && (await q('needs-total').innerText()).trim() === '4' && (await q('needs-more').innerText()).trim() === '+1 more' && /^\s*4 urgent/.test(await q('home-brief').innerText()) && (await page.locator(`#needs-${firstId}`).count()) === 0);

		// 3. Later hides it; one whose Later time has passed shows
		const laterId = (await get('/api/updates/needs?limit=3')).items[0].id;
		await q('needs-later').first().click();
		check(`3@${width}: Later: the store has 3 left and that card is gone`, Boolean(await wait(async () => (await total()) === 3 && (await page.locator(`#needs-${laterId}`).count()) === 0)));
		check(`3b@${width}: with 3 left there is no "+N more"`, Boolean(await wait(async () => (await q('needs-more').count()) === 0, 8000)));
		const file = path.join(sched, 'updates.json');
		const items = JSON.parse(fs.readFileSync(file, 'utf8'));
		for (const i of items) if (i.id === laterId) i.laterUntil = now - 60;
		fs.writeFileSync(file, JSON.stringify(items));
		await goHome();
		check(`3c@${width}: a card whose Later time has passed is back (4 cards total, 3 shown)`, (await total()) === 4 && (await q('needs-card').count()) === 3 && (await page.locator(`#needs-${laterId}`).count()) === 1);

		// 4. "+N more" opens the full list
		await q('needs-more').click();
		await page.waitForURL(/#?\/updates\?needs=1|updates\?needs=1/, { timeout: 15000 });
		check(`4@${width}: "+1 more" opened /updates?needs=1`, /needs=1/.test(page.url()));
		check(`4b@${width}: no horizontal overflow on the list`, await noOverflow());
		await page.goBack().catch(() => {});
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
	model.close();
	fs.rmSync(profile, { recursive: true, force: true });
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
