// Pagination in the REAL Electron app, against a THROWAWAY chat store (:8271) holding 2,000 chats made through the store's API, and this
// worktree's UI build, which must have been built with the throwaway store baked in:
//   (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8271 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: a temp profile, a temp store
// folder, a fake page server on :8272 that answers /health and serves dist. MARGIN_TEST_OFFSCREEN keeps every window off all screens.
// Checks: the sidebar's first paint holds at most 50 chats (plus the pinned one, found deep in the history) and asked the store for a page;
// scrolling to the end loads the next page by itself, without moving the rows above; the keyboard "Load more" works; the search dialog
// (1440) and the search page (390) page their results; the Updates page shows 20 of 45, skeleton rows while the next page comes, a keyboard
// Load more, and Back from an update's chat lands where it was left; no horizontal overflow at 1440 and 390.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pagination-'));
const STORE = 'http://127.0.0.1:8271';
const UIPORT = 8272;
const UI = `http://127.0.0.1:${UIPORT}`;
const CHATS = 2000;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8271', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8273', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// 2,000 chats, newest first by number; the OLDEST (number 2000) is pinned, so it only shows if pinned chats are read on their own
const base = Date.now();
const name = (n) => `Chat ${String(n).padStart(4, '0')}`;
for (let from = 1; from <= CHATS; from += 500) {
	const docs = [];
	for (let n = from; n < from + 500 && n <= CHATS; n++) docs.push({ id: `c-${n}`, name: name(n), lastModified: base - n * 1000, currNode: `m-${n}`, ...(n === CHATS ? { pinned: true } : {}) });
	await post('/api/conversations/put', { docs });
}
// a job with two runs, and 45 updates (the store writes updates.json; the test writes the same shape)
const job = (await post('/api/schedule/create', { name: 'Morning inbox', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const run = (started) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger: 'schedule', answer: 'Nothing needs a reply.', error: '', steps: [] }));
run(now - 7200);
const hex = (n) => n.toString(16).padStart(8, '0');
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify(Array.from({ length: 45 }, (_, i) => ({ id: `u-${hex(i + 1)}`, time: now - (45 - i) * 60, job: job.id, jobName: 'Morning inbox', run: String((now - 7200) * 1000), kind: 'report', urgent: false, title: `Update ${String(i + 1).padStart(2, '0')}`, body: 'A short body.', read: false, notified: true }))));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, MARGIN_TEST_OFFSCREEN: '1' } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => {
		const win = await app.browserWindow(page);

		await win.evaluate((w, [x, y]) => { w.setMinimumSize(300, 300); w.setContentSize(x, y); }, [width, height]);
		await page.waitForTimeout(500);
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const reload = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); };
	// the page scrolls in the app's main area on a desktop and in the window on a phone
	const scrollPos = () => page.evaluate(() => { const a = document.querySelector('[data-app-scroll]'); return a && a.scrollHeight > a.clientHeight ? a.scrollTop : window.scrollY; });
	const scrollEnd = () => page.evaluate(() => { const a = document.querySelector('[data-app-scroll]'); if (a && a.scrollHeight > a.clientHeight) a.scrollTop = a.scrollHeight; else window.scrollTo(0, document.documentElement.scrollHeight); });
	const requests = [];
	page.on('request', (r) => { if (r.url().startsWith(STORE + '/api/conversations?') || r.url() === STORE + '/api/conversations') requests.push(r.url()); });
	let firstBytes = 0;
	page.on('response', async (r) => { if (!firstBytes && r.url().includes('/api/conversations?') && r.url().includes('limit=50') && !r.url().includes('only=')) firstBytes = (await r.body().catch(() => Buffer.alloc(0))).length; });
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	// ---- the sidebar, 1440 ----
	await size(1440, 900);
	const t0 = Date.now();
	await reload('#/home');
	await page.locator('[data-conversation-row]').first().waitFor({ timeout: 30000 });
	const firstPaintMs = Date.now() - t0;
	console.log(`info first conversation row painted ${firstPaintMs} ms after reload; first page response ${firstBytes} bytes (store holds ${CHATS} chats)`);
	const rows = () => page.locator('[data-conversation-row]').count();
	const more = page.getByRole('button', { name: 'Show more' });
	await more.click();
	await page.waitForTimeout(500);
	const first = await rows();
	check(`S1: first paint of the sidebar holds at most 50 chats plus the pinned one (${first} rows, of ${CHATS})`, first > 6 && first <= 51);
	check('S2: the pinned chat from the far end of the history is in Pinned on the first paint', (await page.locator('[data-conversation-row="c-2000"]').count()) === 1);
	check('S3: every request for the chat list carried a limit (none asked for everything)', requests.length > 0 && requests.every((u) => u.includes('limit=')));
	check('S4: the sidebar ends with a Load more button', await page.getByTestId('sidebar-load-more').isVisible());

	// the next page is asked for when the end of the list scrolls near
	await page.getByTestId('sidebar-end').scrollIntoViewIfNeeded();
	const grew = await wait(async () => (await rows()) > first, 15000);
	await page.waitForTimeout(1200);
	const afterRows = await rows();
	check(`S5: scrolling to the end loaded exactly the next page by itself (${first} to ${afterRows} rows)`, Boolean(grew) && afterRows === first + 50);
	// someone who reduces motion gets nothing by itself: the page comes from the button, by keyboard
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.getByTestId('sidebar-end').scrollIntoViewIfNeeded();
	await page.getByTestId('sidebar-load-more').waitFor({ timeout: 10000 });
	await page.waitForTimeout(1500);
	const beforeKey = await rows();
	check(`S5b: with reduced motion, scrolling to the end loads nothing by itself (${beforeKey} rows)`, beforeKey === afterRows);
	// the row just above the button must not move while the skeleton rows and then the page arrive
	const above = page.locator('[data-conversation-row]').nth(beforeKey - 1);
	const aboveTop = () => above.evaluate((e) => e.getBoundingClientRect().top);
	await page.getByTestId('sidebar-load-more').focus();
	const topBefore = await aboveTop();
	await page.keyboard.press('Enter');
	check('S7: Enter on Load more loaded exactly one more page', Boolean(await wait(async () => (await rows()) === beforeKey + 50, 15000)));
	await page.waitForTimeout(800);
	check(`S6: the row above the button did not move when the page arrived (moved ${Math.abs((await aboveTop()) - topBefore)}px)`, Math.abs((await aboveTop()) - topBefore) <= 1);
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	check('S8: no horizontal overflow at 1440', await noOverflow());
	console.log(`info sidebar rows: ${first} on first paint, ${afterRows} after one scroll, ${await rows()} after the keyboard page`);

	// ---- the search dialog, 1440 ----
	await page.keyboard.press('Meta+k');
	await page.getByPlaceholder('Search', { exact: true }).fill('Chat 0');
	await page.getByTestId('search-chats-end').waitFor({ timeout: 15000 });
	const options = () => page.locator('#search-results [role=option]').count();
	const searchFirst = await options();
	check(`D1: the search dialog's first answer is one page of titles (${searchFirst} options for ${CHATS} chats)`, searchFirst >= 40 && searchFirst <= 70);
	await page.getByTestId('search-chats-load-more').click();
	check('D2: Load more at the end of Chats brings the next page', Boolean(await wait(async () => (await options()) > searchFirst, 15000)));
	await page.keyboard.press('Escape');

	// ---- the Updates page, both widths ----
	for (const width of [1440, 390]) {
		await size(width, 900);
		await reload('#/updates');
		await page.getByTestId('update-row').first().waitFor({ timeout: 30000 });
		const updateRows = () => page.getByTestId('update-row').count();
		const titles = () => page.getByTestId('update-row').evaluateAll((els) => els.map((e) => e.querySelector('[data-testid=update-open]').innerText.split('\n')[0]));
		check(`U1@${width}: 20 of 45 updates on the first page, newest first`, (await updateRows()) === 20 && (await titles())[0] === 'Update 45');
		// a phone has no sidebar badge: the count comes from the store there
		check(`U2@${width}: the unread count is all 45, not the 20 loaded`, width === 390 ? (await (await fetch(STORE + '/api/updates?limit=1')).json()).unread >= 44 : (await page.getByTestId('updates-badge').first().innerText()) === '45');
		// skeleton rows while the next page comes (the store's answer is held back)
		await page.route('**/api/updates*cursor=*', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
		await page.getByTestId('updates-end').scrollIntoViewIfNeeded();
		// reduced motion is off here, so scrolling to the end loads by itself
		const sawSkeleton = await page.getByTestId('updates-more-loading').waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
		check(`U3@${width}: skeleton rows show while the next page loads, in place of the button`, sawSkeleton && (await page.getByTestId('skeleton').count()) >= 2 && (await page.getByTestId('updates-load-more').count()) === 0);
		check(`U4@${width}: the next page appended (40 rows), nothing duplicated`, Boolean(await wait(async () => (await updateRows()) === 40)) && new Set(await titles()).size === 40);
		await page.unroute('**/api/updates*cursor=*');
		await page.getByTestId('updates-end').scrollIntoViewIfNeeded();
		await page.getByTestId('updates-load-more').waitFor({ timeout: 10000 });
		await page.getByTestId('updates-load-more').focus();
		await page.keyboard.press('Enter');
		check(`U5@${width}: keyboard Load more brought the last 5 and the button went away`, Boolean(await wait(async () => (await updateRows()) === 45)) && (await page.getByTestId('updates-load-more').count()) === 0);
		check(`U6@${width}: no horizontal overflow`, await noOverflow());
		// Back keeps the place: scroll down to a row, open it, go Back
		// the row goes to the middle of the screen, as a person scrolling to it would leave it: at the very top edge it sits under the phone's fixed top bar, and Playwright's click then scrolls it clear of the bar before the press (moving the place being measured)
		await page.getByTestId('update-row').nth(30).evaluate((row) => row.scrollIntoView({ block: 'center' }));
		await page.waitForTimeout(400);
		const placed = await scrollPos();
		await page.getByTestId('update-open').nth(30).click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		await page.evaluate(() => history.back());
		await page.getByTestId('update-row').first().waitFor({ timeout: 20000 });
		await page.waitForTimeout(800);
		const back = await scrollPos();
		check(`U7@${width}: Back from the chat kept the pages loaded (${await updateRows()} rows) and the place (${Math.round(placed)} then ${Math.round(back)})`, (await updateRows()) >= 40 && placed > 0 && Math.abs(back - placed) < 120);
	}

	// ---- the search page, 390 ----
	await size(390, 800);
	await reload('#/search');
	await page.getByPlaceholder('Search conversations...').fill('Chat 0');
	await page.locator('[data-conversation-row]').first().waitFor({ timeout: 20000 });
	const pageRows = () => page.locator('[data-conversation-row]').count();
	const pf = await pageRows();
	check(`P1@390: the search page's first answer is one page (${pf} rows for ${CHATS} chats)`, pf > 0 && pf <= 50);
	await page.getByTestId('search-page-end').scrollIntoViewIfNeeded();
	check('P2@390: scrolling to the end loads the next page', Boolean(await wait(async () => (await pageRows()) > pf, 15000)));
	check('P3@390: no horizontal overflow', await noOverflow());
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
