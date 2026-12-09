// Back and Forward in the title bar, in the REAL Electron app, against a THROWAWAY chat store (:8195) and this worktree's UI build,
// built with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8195 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder,
// a fake page server on :8196 that answers /health and serves dist.
// At 1440, 1024, 768 and 390 wide:
//   - both keys are there, 44px tall on touch widths, inside the 52px strip, and overlap nothing (top-right keys, the phone menu key)
//   - the strip is a drag region, the keys are no-drag, and the strip is covered end to end by the strip or a key (nothing else lies on it)
//   - Home -> Scheduled -> a job -> a run's chat -> Updates, then Back x4 lands on each page in turn, Forward once, Cmd+[ and Cmd+] work
//   - Back is disabled at the start and Forward after the newest page; states are read from the buttons, not from text
//   - dead ends: a job and a chat that do not exist show a visible way out (a link or key that leads somewhere), not a forever skeleton
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const dist = path.resolve(dir, '../ui/apps/chat/dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'titlebar-nav-'));
const STORE = 'http://127.0.0.1:8195';
const UIPORT = 8196;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8195', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', prefsFile, '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8197', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

const job = (await post('/api/schedule/create', { name: 'Email check every weekday morning', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
fs.writeFileSync(path.join(runsDir, `${(now - 600) * 1000}.json`), JSON.stringify({ job: job.id, started: now - 600, finished: now - 591, status: 'ok', trigger: 'manual', answer: 'Two mails need a reply.', error: '', steps: [] }));

// one unread update, so the bell pill shows in the top-right group
fs.writeFileSync(path.join(tmp, 'schedule', 'updates.json'), JSON.stringify([{ id: 'u-00000001', time: now - 100, job: job.id, jobName: 'Email check', kind: 'report', urgent: false, title: 'Two mails need a reply', body: 'Two mails need a reply.', read: false, notified: true }]));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow, webContents }, [src, a]) => { const w = BrowserWindow.fromWebContents(webContents.getAllWebContents().find((x) => x.getType() === 'window' && x.getURL().startsWith('http://127.0.0.1'))); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	const size = async (width, height) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const hash = () => page.evaluate(() => location.hash.split('?')[0]);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
	const enabled = async (id) => !(await page.getByTestId(id).isDisabled());
	const settle = () => page.waitForTimeout(700);
	// the sidebar's own row; on a phone the sidebar sits under the page until the menu key slides it aside
	// Scheduled and Updates are rows of the desktop sidebar; the phone drawer has neither (Home's Scheduled "See all" opens it), so a
	// phone walks Home -> Scheduled -> job -> run chat -> a new chat. Returns the page kind of the 2nd and 5th step.
	const hasRow = (label) => page.locator('aside button').filter({ hasText: label }).first().isVisible();
	const toScheduled = async () => {
		if (await hasRow('Scheduled')) await page.locator('aside button').filter({ hasText: 'Scheduled' }).first().click();
		else await page.getByTestId('home-fold-head-scheduled').getByRole('button', { name: /See all/ }).click();
		await settle();
	};
	const toLast = async () => {
		if (await hasRow('Updates')) { await page.locator('aside button').filter({ hasText: 'Updates' }).first().click(); await settle(); return '#/updates'; }
		await page.locator('[aria-label="Expand navigation"]:not([inert] *)').last().click();
		await page.waitForTimeout(800);
		await page.getByRole('button', { name: 'New chat' }).last().click();
		await settle();
		return null;
	};

	let first = true;
	for (const [w, h] of [[1440, 900], [1024, 800], [768, 900], [390, 800]]) {
		await size(w, h);
		// the first width starts from the app's own first page (a fresh window has nothing behind it); later widths start from a new Home entry
		if (first) { await page.waitForLoadState('load'); } else { await page.evaluate(() => { location.hash = '#/home'; }); }
		await page.getByTestId('titlebar').waitFor({ timeout: 20000 });
		await page.waitForTimeout(1500);
		const touch = w < 768;

		// -- layout of the strip and its keys
		const strip = await page.getByTestId('titlebar').boundingBox();
		const back = await page.getByTestId('nav-back').boundingBox();
		const fwd = await page.getByTestId('nav-forward').boundingBox();
		check(`@${w}: the strip is 52px tall and spans the window (${Math.round(strip.width)}x${Math.round(strip.height)})`, Math.round(strip.height) === 52 && strip.x === 0 && Math.round(strip.width) === w);
		check(`@${w}: both keys sit inside the strip, vertically centred, Back left of Forward`, [back, fwd].every((b) => b.y >= strip.y && b.y + b.height <= strip.y + strip.height && Math.abs(b.y + b.height / 2 - (strip.y + strip.height / 2)) <= 1) && back.x < fwd.x);
		check(`@${w}: the keys start clear of the traffic lights (x ${Math.round(back.x)} >= 80)`, back.x >= 80);
		check(`@${w}: the keys are ${touch ? '>= 44px (touch)' : '>= 32px'} (${Math.round(back.width)}x${Math.round(back.height)})`, touch ? back.width >= 44 && back.height >= 44 && fwd.width >= 44 && fwd.height >= 44 : back.width >= 32 && back.height >= 32);
		const pill = await page.getByLabel(/unread updates/).boundingBox();
		check(`@${w}: the unread bell pill is centred in the strip (pill centre ${pill && Math.round(pill.y + pill.height / 2)}, strip centre ${strip.y + strip.height / 2})`, !!pill && Math.abs(pill.y + pill.height / 2 - (strip.y + strip.height / 2)) <= 1);
		if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-${w}.png`, clip: { x: 0, y: 0, width: w, height: 160 } });
		const others = [];
		for (const loc of [page.getByTestId('top-right-keys'), page.getByRole('button', { name: 'Expand navigation' })]) if (await loc.count()) { const b = await loc.first().boundingBox(); if (b) others.push(b); }
		check(`@${w}: the keys overlap neither the top-right keys nor the phone menu key (${others.length} checked)`, others.every((o) => !hit(back, o) && !hit(fwd, o)));
		check(`@${w}: the key's tooltips and labels exist`, (await page.getByTestId('nav-back').getAttribute('aria-label')) === 'Back' && (await page.getByTestId('nav-forward').getAttribute('aria-label')) === 'Forward');
		const regions = await page.evaluate(() => { const s = (id) => getComputedStyle(document.querySelector(`[data-testid=${id}]`)).getPropertyValue('-webkit-app-region'); return { strip: s('titlebar'), keys: s('titlebar-keys'), back: getComputedStyle(document.querySelector('[data-testid=nav-back]')).getPropertyValue('-webkit-app-region'), right: [...document.querySelectorAll('[data-testid=top-right-keys]')].map((x) => getComputedStyle(x).getPropertyValue('-webkit-app-region')) }; });
		check(`@${w}: the bell and side-panel keys sit in a no-drag box, or a real click is swallowed by the strip (${regions.right.join(',')})`, regions.right.length > 0 && regions.right.every((r) => r === 'no-drag'));
		check(`@${w}: the strip drags (${regions.strip}) and the keys do not (${regions.keys})`, regions.strip === 'drag' && regions.keys === 'no-drag');
		// every point along the strip belongs to the strip, its keys, or a button of the top-right group (which is a no-drag button by design)
		const stray = await page.evaluate(() => { const bad = []; for (let x = 0; x < innerWidth; x += 8) { const el = document.elementFromPoint(x, 22); if (!el) continue; if (el.closest('[data-testid=titlebar]') || el.closest('[data-testid=top-right-keys]')) continue; bad.push(`${x}:${el.tagName}.${(el.getAttribute('data-testid') || el.className || '').toString().slice(0, 30)}`); } return bad; });
		check(`@${w}: nothing but the strip, its keys and the top-right keys lies on the strip (${stray.length ? stray.slice(0, 4).join(', ') : 'clean'})`, stray.length === 0);
		check(`@${w}: no horizontal overflow`, await noOverflow());

		// -- the walk
		const start = await hash();
		if (first) check(`@${w}: a fresh window has nothing to go back or forward to (${start})`, !(await enabled('nav-back')) && !(await enabled('nav-forward')));
		const trail = [start];
		await toScheduled(); trail.push(await hash());
		check(`@${w}: Scheduled opened`, trail[1] === '#/scheduled');
		await page.locator(`[data-testid=scheduled-card][data-job="${job.id}"]`).getByTestId('row-open').click(); await page.getByTestId('history-run').first().waitFor({ timeout: 20000 }); await settle(); trail.push(await hash());
		check(`@${w}: the job page opened`, trail[2] === `#/scheduled/${job.id}`);
		await page.getByTestId('history-run').first().click(); await page.waitForURL(/#\/chat\//, { timeout: 20000 }); await settle(); trail.push(await hash());
		check(`@${w}: the run's chat opened`, /^#\/chat\//.test(trail[3]));
		const lastWant = await toLast(); trail.push(await hash());
		check(`@${w}: the fifth page opened (${trail[4]})`, lastWant ? trail[4] === lastWant : trail[4] !== trail[3]);
		check(`@${w}: Back is on, Forward is off after the newest page`, (await enabled('nav-back')) && !(await enabled('nav-forward')));
		for (let i = trail.length - 2; i >= 0; i--) {
			await page.getByTestId('nav-back').click(); await settle();
			const at = await hash();
			check(`@${w}: Back lands on ${trail[i]} (${at})`, at === trail[i]);
		}
		check(`@${w}: back at the start Forward is on${first ? ' and Back is off' : ''}`, (await enabled('nav-forward')) && (!first || !(await enabled('nav-back'))));
		await page.getByTestId('nav-forward').click(); await settle();
		check(`@${w}: Forward lands on ${trail[1]} (${await hash()})`, (await hash()) === trail[1]);
		await page.keyboard.press('Meta+BracketRight'); await settle();
		check(`@${w}: Cmd+] goes forward to ${trail[2]} (${await hash()})`, (await hash()) === trail[2]);
		await page.keyboard.press('Meta+BracketLeft'); await settle();
		check(`@${w}: Cmd+[ goes back to ${trail[1]} (${await hash()})`, (await hash()) === trail[1]);
		// a new page after going back drops Forward
		await toLast();
		check(`@${w}: a new page after going back turns Forward off`, !(await enabled('nav-forward')));
		first = false;
	}

	// -- dead ends: a page that cannot load must say so and show a way out within a few seconds
	const deadEnd = async (name, url, wants) => {
		await size(1440, 900);
		await page.evaluate((u) => { location.hash = u; }, url);
		await page.waitForTimeout(9000);
		const out = await page.evaluate(() => { const main = document.querySelector('[data-testid=app-main]'); const skeleton = !!main?.querySelector('[class*=animate-pulse], [data-testid*=loading]'); const labels = [...(main?.querySelectorAll('a,button') ?? [])].map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim().toLowerCase()); return { skeleton, labels }; });
		check(`dead end ${name}: no skeleton left after 9s (${out.skeleton ? 'still loading' : 'settled'})`, !out.skeleton);
		check(`dead end ${name}: a visible way out (${wants}) among [${out.labels.filter(Boolean).slice(0, 8).join(' | ')}]`, out.labels.some((l) => /back|retry|home|all tasks|scheduled/.test(l)));
		check(`dead end ${name}: the title bar Back key is enabled`, await enabled('nav-back'));
	};
	await page.evaluate(() => { location.hash = '#/home'; });
	await deadEnd('missing job page', '#/scheduled/does-not-exist', 'a link back to Scheduled or a retry');
	// a chat that is gone sends the person to a new chat: that must REPLACE its entry, or Back from the new chat lands on it and bounces forward (a trap)
	await size(1440, 900);
	await page.evaluate(() => { location.hash = '#/home'; });
	await page.waitForTimeout(1000);
	await page.evaluate(() => { location.hash = '#/chat/does-not-exist'; });
	await page.waitForTimeout(3000);
	const afterGone = await hash();
	check(`dead end missing chat: the person is not left on the missing chat (${afterGone})`, !afterGone.includes('does-not-exist'));
	await page.getByTestId('nav-back').click(); await settle();
	check(`dead end missing chat: Back from the new chat lands on Home, not on the missing chat again (${await hash()})`, (await hash()) === '#/home');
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
