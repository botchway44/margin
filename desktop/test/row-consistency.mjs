// Row consistency in the REAL Electron app (off screen): Scheduled is ONE list with row dividers and plain-words schedules, and the Scheduled, Updates, sidebar and
// Search rows all paint the SAME hover fill; Systems says "Running since HH:MM". THROWAWAY store (:8341), page server (:8342), temp profile and data folder.
// Build the UI first with the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8341 npm run build)   Env: SHOTS=<dir> takes 1440/390 dark+light screenshots.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'row-consistency-'));
const STORE = 'http://127.0.0.1:8341';
const UIPORT = 8342;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8341', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--agent-url', 'http://127.0.0.1:8143', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// seeded through the store's API: three jobs (one every 2 hours, which used to show as raw cron), updates written the way the store keeps them, chats
const mk = async (name, prompt, schedule) => (await post('/api/schedule/create', { name, prompt, schedule, report: 'always' })).job;
const jobs = [await mk('Morning inbox', 'Read my unread mail and tell me what needs a reply today.', '52 8,18 * * *'), await mk('Server check', 'Check that the server answers and report how long it took.', '0 */2 * * *'), await mk('Job applications', 'Look at the job boards I follow and list new roles.', '0 9 * * 1-5')];
const now = Math.floor(Date.now() / 1000);
const update = (job, title, mins, extra = {}) => ({ id: 'u-' + Math.random().toString(16).slice(2, 10).padEnd(8, '0'), time: now - mins * 60, job: job.id, jobName: job.name, run: '', kind: 'report', urgent: false, title, body: 'A short line about what was found.', read: false, notified: true, ...extra });
fs.mkdirSync(path.join(tmp, 'schedule'), { recursive: true });
const existing = fs.existsSync(path.join(tmp, 'schedule', 'updates.json')) ? JSON.parse(fs.readFileSync(path.join(tmp, 'schedule', 'updates.json'), 'utf8') || '[]') : [];
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([...existing, update(jobs[0], '3 messages need a reply', 20), update(jobs[1], 'The server did not answer', 90, { kind: 'problem', urgent: true }), update(jobs[2], '4 new roles match', 300)]));
for (const [id, name, ago] of [['c-1', 'Plan the trip to Kumasi', 30], ['c-2', 'Explain the lease clause', 200]]) await post('/api/conversations/put', { docs: [{ id, name, lastModified: (now - ago * 60) * 1000, currNode: '', mostRecentRole: 'user' }] });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, MARGIN_TEST_OFFSCREEN: '1', LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = async (fn, ...args) => (await app.browserWindow(page)).evaluate((w, [src, a]) => new Function('w', 'a', src)(w, a), [fn, args]);
	const size = async (width, height) => {
		await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height);
		await page.waitForTimeout(500);
	};
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const SHOTS = process.env.SHOTS;
	const theme = (mode) => page.evaluate((m) => document.documentElement.classList.toggle('dark', m === 'dark'), mode);
	const go = async (hash, id) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.getByTestId(id).first().waitFor({ timeout: 25000 }); await page.waitForTimeout(600); };
	/** the row's background before and while the pointer rests on it: a hover must paint a fill, and the same one everywhere */
	const hoverFill = async (locator) => {
		await page.mouse.move(0, 0);
		await page.waitForTimeout(300);
		const bg = (e) => getComputedStyle(e).backgroundColor;
		const before = await locator.evaluate(bg);
		await locator.hover();
		await page.waitForTimeout(350);
		return { before, after: await locator.evaluate(bg), radius: await locator.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius)) };
	};
	const painted = (f) => f.after !== f.before && f.after !== 'rgba(0, 0, 0, 0)' && f.radius >= 6;
	const fills = {};

	for (const width of [1440, 390]) {
		await size(width, width === 1440 ? 900 : 844);
		const w = `@${width}`;

		// ---- Scheduled: ONE list with the normal row dividers, plain-words schedules ----
		await go('#/scheduled', 'scheduled-card');
		const cards = page.getByTestId('scheduled-card');
		check(`1${w}: the seeded jobs are rows of ONE list`, (await cards.count()) >= 3 && (await page.getByTestId('scheduled-list').count()) === 1);
		const box = await cards.evaluateAll((els) => els.map((e) => { const c = getComputedStyle(e); return { radius: parseFloat(c.borderTopLeftRadius), top: parseFloat(c.borderTopWidth), bottom: parseFloat(c.borderBottomWidth), left: parseFloat(c.borderLeftWidth), bg: c.backgroundColor }; }));
		check(`2${w}: rows are not bordered cards: no box border, no rounding, a divider line under each (${JSON.stringify(box[0])})`, box.every((b) => b.radius === 0 && b.top === 0 && b.left === 0 && b.bottom >= 1 && b.bg === 'rgba(0, 0, 0, 0)'));
		const text = await page.getByTestId('scheduled-list').innerText();
		check(`3${w}: schedules are in plain words ("Every 2 hours", "At 09:00 AM on weekdays"), never raw cron`, text.includes('Every 2 hours') && text.includes('At 09:00 AM on weekdays') && !/\*\/2|\* \* /.test(text));
		check(`4${w}: the row shows the chevron affordance and opens its job`, (await cards.first().getByTestId('row-affordance').count()) === 1);
		if (width === 1440) {
			fills.scheduled = await hoverFill(cards.nth(1).getByTestId('row-open'));
			check(`5${w}: hovering a Scheduled row paints the shared rounded fill (${fills.scheduled.before} -> ${fills.scheduled.after}, radius ${fills.scheduled.radius})`, painted(fills.scheduled));
		}
		const tip = await cards.first().getByTestId('row-status').getAttribute('data-hint');
		check(`6${w}: the status chip has a tooltip with the full state ("${tip}")`, Boolean(tip) && tip.length > 6);
		if (width <= 390) check(`7${w}: tap targets on a row and its menu are at least 44px`, await cards.first().evaluate((e) => [...e.querySelectorAll('[data-testid=row-open],[data-testid=scheduled-menu]')].every((b) => b.getBoundingClientRect().height >= 43.5 && b.getBoundingClientRect().width >= 43.5)));
		check(`8${w}: no horizontal overflow on Scheduled`, await noOverflow());
		if (SHOTS) for (const mode of ['dark', 'light']) { await theme(mode); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, `rows-scheduled-${width}-${mode}.png`) }); }
		await theme('light'); // the app's starting theme, so every fill is measured in the same one

		// ---- the job's own page: the schedule in words, the run history rows share the fill ----
		await go(`#/scheduled/${jobs[1].id}`, 'scheduled-detail');
		check(`9${w}: the job page says "Every 2 hours", not the cron text`, (await page.getByTestId('scheduled-detail').innerText()).includes('Every 2 hours') && !(await page.getByTestId('scheduled-detail').innerText()).includes('0 */2'));
		await go(`#/scheduled/${jobs[1].id}?edit=1`, 'edit-name').catch(() => {});
		check(`10${w}: the edit screen's summary says "Every 2 hours"`, (await page.locator('body').innerText()).includes('Every 2 hours'));

		// ---- Updates ----
		await go('#/updates', 'update-row');
		const urows = page.getByTestId('update-row');
		check(`11${w}: Updates rows have a divider, the chevron and a tooltip on the failed pill`, (await urows.count()) === 3 && (await urows.first().getByTestId('row-open').count()) + (await urows.first().locator('svg[aria-hidden=true]').count()) >= 1 && ((await page.getByTestId('update-failed').getAttribute('data-hint')) ?? '').length > 6);
		if (width === 1440) {
			fills.updates = await hoverFill(urows.nth(1).getByTestId('update-open'));
			check(`12${w}: hovering an Updates row paints the same fill (${fills.updates.after})`, painted(fills.updates) && fills.updates.after === fills.scheduled.after);
		}
		check(`13${w}: no horizontal overflow on Updates`, await noOverflow());
		if (SHOTS) for (const mode of ['dark', 'light']) { await theme(mode); await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOTS, `rows-updates-${width}-${mode}.png`) }); }
		await theme('light'); // the app's starting theme, so every fill is measured in the same one

		// ---- the sidebar's Recent conversations and the Search dialog (the sidebar is a drawer on a phone) ----
		if (width === 1440) {
			const chat = page.locator('[data-conversation-row]').first();
			await chat.waitFor({ timeout: 20000 });
			fills.sidebar = await hoverFill(chat);
			check(`14${w}: hovering a sidebar chat paints the same fill (${fills.sidebar.after})`, painted(fills.sidebar) && fills.sidebar.after === fills.scheduled.after);
			await page.keyboard.press('Meta+k');
			await page.locator('#search-result-0, [role=option]').first().waitFor({ timeout: 8000 }).catch(() => {});
			const opt = page.locator('[role=option]').nth(1);
			if (await opt.count()) {
				fills.search = await hoverFill(opt);
				check(`15${w}: hovering a Search result paints the same fill (${fills.search.after})`, painted(fills.search) && fills.search.after === fills.scheduled.after);
			} else check(`15${w}: the Search dialog opened with results`, false);
			await page.keyboard.press('Escape');
		}

		// ---- Home > Systems: "Running since HH:MM" on the running state ----
		await go('#/systems', 'systems-page');
		await page.waitForTimeout(2500);
		const hints = await page.getByTestId('home-systems').locator('[data-testid=row-status]').evaluateAll((els) => els.map((e) => e.getAttribute('data-hint')));
		check(`16${w}: the running parts say when they started (${hints.filter((h) => /^Running since/.test(h ?? '')).length} of ${hints.length}: ${hints.filter(Boolean).slice(0, 3).join(' | ')})`, hints.filter((h) => /^Running since \d\d:\d\d\.$/.test(h ?? '')).length >= 2);
		check(`17${w}: no horizontal overflow on Systems`, await noOverflow());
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
