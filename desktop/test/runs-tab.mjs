// The Runs tab of the ONE side panel, in the REAL Electron app, against a THROWAWAY chat store (:8196), a fake page server on :8197 serving this
// worktree's UI build (built with the throwaway store baked in:  VITE_STORE_URL=http://127.0.0.1:8196 npm run build), a temp profile and temp prefs.
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched.
// At 1440, 1024, 768 and 390:
//   - a run chat: exactly ONE right-panel toggle in the top-right, no data-testid="runs-rail*" anywhere; at >= 768 opening the panel shows a
//     Runs tab that is selected; at 390 (no side panel on phones) a visible "See all runs" link reaches the job page
//   - Home, /scheduled, the job page, a normal chat (visited after the run chat): no Runs tab, still one toggle, no runs-rail
//   - leaving the run chat returns the panel to the tab it had before
//   - at 1440 the panel drags, an arrow key moves it, the width is kept in the store's prefs and survives a reload
//   - Back/Forward walk through run chat -> Home -> /scheduled -> normal chat and back; no overflow, no overlap of the top-right keys with the panel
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
const dist = pageFor('http://127.0.0.1:8196');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-tab-'));
const STORE = 'http://127.0.0.1:8196';
const UIPORT = 8197;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const get = async (p) => (await fetch(STORE + p)).json();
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8196', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', prefsFile, '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8198', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// a job with a long name (the header chip must truncate) and two kept runs, written the way the store writes them
const job = (await post('/api/schedule/create', { name: 'Email check every weekday', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8,18 * * *', report: 'always' })).job;
const runsDir = path.join(tmp, 'schedule', 'runs', job.id);
fs.mkdirSync(runsDir, { recursive: true });
const now = Math.floor(Date.now() / 1000);
const record = (started, trigger, answer) => fs.writeFileSync(path.join(runsDir, `${started * 1000}.json`), JSON.stringify({ job: job.id, started, finished: started + 9, status: 'ok', trigger, answer, error: '', steps: [] }));
record(now - 7200, 'schedule', 'Nothing needs a reply.');
record(now - 600, 'manual', 'Two mails need a reply.');
// a normal chat, shaped like the app writes one
const plainId = crypto.randomUUID();
const root = { id: crypto.randomUUID(), convId: plainId, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 5000 };
const ask = { id: crypto.randomUUID(), convId: plainId, role: 'user', type: 'text', content: 'A plain question', extra: [], parent: root.id, children: [], timestamp: Date.now() - 4000 };
root.children.push(ask.id);
await post('/api/conversations/put', { docs: [{ id: plainId, name: 'A plain chat', lastModified: Date.now(), currNode: ask.id }] });
await post('/api/messages/put', { docs: [root, ask] });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await setViewport(app, page, width, height, 500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const go = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.waitForLoadState('load'); await page.waitForTimeout(1500); };
	// the gap between a row's fill (the button) and its first and last child, in px
	const gaps = (locator) => locator.evaluate((btn) => { const b = btn.getBoundingClientRect(); const kids = [...btn.children]; const first = kids[0].getBoundingClientRect(); const last = kids[kids.length - 1].getBoundingClientRect(); return { left: Math.round(first.left - b.left), right: Math.round(b.right - last.right), height: Math.round(b.height) }; });
	const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;


	const hash = () => page.evaluate(() => location.hash.split('?')[0]);
	const enabled = async (id) => !(await page.getByTestId(id).isDisabled());
	const settle = () => page.waitForTimeout(700);
	const navigate = async (h) => { await page.evaluate((x) => { location.hash = x; }, h); await settle(); };
	// the top-right group never lies over the panel, and holds at most ONE panel toggle; nothing carries a runs-rail test id
	const keysClean = async (label) => {
		const toggles = await page.getByTestId('side-panel-toggle').count();
		const rails = await page.evaluate(() => document.querySelectorAll('[data-testid^="runs-rail"]').length);
		const opened = await page.getByTestId('side-panel').count();
		check(`${label}: one panel toggle when closed, none when open or on a phone (${toggles}) and no runs-rail element (${rails})`, toggles === (opened || (await page.evaluate(() => innerWidth < 768)) ? 0 : 1) && rails === 0);
	};
	// real in-app navigation (a typed hash reloads the page and would reset the panel): the desktop sidebar's own rows
	const side = async (label) => { const row = page.getByRole('button', { name: label }).locator('visible=true'); if (!(await row.count())) { await page.getByRole('button', { name: 'Expand navigation' }).locator('visible=true').first().click(); await page.waitForTimeout(600); } await page.getByRole('button', { name: label }).locator('visible=true').first().click(); await settle(); };
	// the top-right cluster (bell, panel toggle) is pinned to the window's right edge whatever the panel does
	const clusterPinned = async (label) => {
		const box = await page.getByTestId('top-right-keys').boundingBox();
		const vw = await page.evaluate(() => document.documentElement.clientWidth);
		const gap = Math.round(vw - (box.x + box.width));
		const kids = await Promise.all((await page.getByTestId('top-right-keys').locator('button').all()).map((b) => b.boundingBox()));
		const none = kids.every((a, i) => kids.every((b, j) => i === j || !hit(a, b)));
		const panel = await page.getByTestId('side-panel').boundingBox().catch(() => null);
		// the first thing in the strip (a tab, or under 1024 px the tabs button) and the strip's own row: both exist exactly when the panel does
		const head = panel ? await page.locator('[data-testid=side-strip] [role=tab], [data-testid=side-tabs-button]').first().boundingBox().catch(() => null) : null;
		const row = panel ? await page.getByTestId('side-strip').boundingBox().catch(() => null) : null;
		check(`${label}: the keys' right edge is ${gap}px from the window edge (<= 16), they overlap each other: ${!none}, and clear the panel header: ${row ? !hit(box, row) : 'n/a'}`, gap <= 16 && none && (!row || !hit(box, row)) && !head === !row);
	};
	/** the strip lists its tabs by name (data-tabs) and the active one (data-active): the same at every width, where under 1024 px the tabs are one button */
	const stripTabs = async () => ((await page.getByTestId('side-strip').getAttribute('data-tabs').catch(() => null)) ?? '').split(' ').filter(Boolean);
	const pending = async () => (await stripTabs()).filter((t) => t === 'runs').length;
	const activeTab = () => page.getByTestId('side-strip').getAttribute('data-active').catch(() => null);

	for (const [w, h] of [[1440, 900], [1024, 800], [768, 900], [390, 800]]) {
		await size(w, h);
		const phone = w < 768;
		await go('#/home');
		check(`@${w}: Home before any run chat: no Runs tab, no runs-rail`, (await pending()) === 0);
		await keysClean(`home@${w}`);
		await clusterPinned(`home@${w}`);

		// the run chat, entered from the job page
		await navigate(`#/scheduled/${job.id}`);
		check(`@${w}: the job page has no Runs tab and no runs-rail`, (await pending()) === 0 && (await page.evaluate(() => document.querySelectorAll('[data-testid^="runs-rail"]').length)) === 0);
		await page.getByTestId('history-run').first().click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		const runChat = await hash();
		await settle();
		await keysClean(`run chat@${w}`);
		if (phone) {
			check(`@${w}: a phone has no side panel toggle, but a visible link reaches the job page`, (await page.getByTestId('side-panel-toggle').count()) === 0);
			const link = page.getByTestId('runs-link');
			await link.waitFor({ timeout: 10000 });
			const lb = await link.boundingBox();
			check(`@${w}: the "See all runs" link is >= 44px tall (${Math.round(lb.height)})`, lb.height >= 44);
			await link.click(); await settle();
			check(`@${w}: the link opens the job page (${await hash()})`, (await hash()) === `#/scheduled/${job.id}`);
			await page.goBack(); await settle();
			check(`@${w}: Back returns to the run chat`, (await hash()) === runChat);
		} else {
			// the run chat's panel was left open at the width before and is kept per chat (C-386): it is open when the chat is opened again
			if (await page.getByTestId('side-panel-toggle').count()) await page.getByTestId('side-panel-toggle').click();
			await page.getByTestId('side-panel').waitFor();
			await page.getByTestId('runs-tab').waitFor({ timeout: 10000 });
			check(`@${w}: the Runs tab is present and selected, the list shows both runs`, (await activeTab()) === 'runs' && (await page.getByTestId('runs-tab-run').count()) === 2 && (await page.locator('[data-testid=runs-tab-run][data-current=true]').count()) === 1);
			await keysClean(`run chat open@${w}`);
			await clusterPinned(`run chat open@${w}`);
			const panel = await page.getByTestId('side-panel').boundingBox();
			const kb = await Promise.all((await page.getByTestId('top-right-keys').locator('button').all()).map((b) => b.boundingBox()));
			check(`@${w}: the top-right keys do not lie over the panel`, kb.every((k) => !hit(k, panel)));
			check(`@${w}: no horizontal overflow with the panel open`, await noOverflow());
			if (w === 1440) {
				const before = (await page.getByTestId('side-panel').boundingBox()).width;
				const hd = await page.getByTestId('side-panel-handle').boundingBox();
				const hx = hd.x + hd.width / 2, hy = hd.y + hd.height / 2;
				await page.mouse.move(hx, hy); await page.mouse.down();
				await page.mouse.move(hx - 40, hy, { steps: 4 }); await page.mouse.move(hx - 90, hy, { steps: 4 });
				await page.mouse.up();
				const dragged = Math.round((await page.getByTestId('side-panel').boundingBox()).width);
				check(`@${w}: dragging the handle widens the panel (${Math.round(before)} -> ${dragged})`, dragged > before + 60);
				await clusterPinned(`dragged wide@${w}`);
				await page.getByTestId('side-panel-handle').focus();
				await page.keyboard.press('ArrowRight');
				const afterKey = Math.round((await page.getByTestId('side-panel').boundingBox()).width);
				check(`@${w}: ArrowRight narrows it by 24 (${dragged} -> ${afterKey})`, Math.abs(dragged - afterKey - 24) <= 1);
				const readSaved = () => fetch(STORE + '/api/prefs').then((r) => r.json()).then((j) => j.items?.['Margin.sidePanelWidth']).catch(() => null);
				await wait(async () => (await readSaved()) === String(afterKey));
				check(`@${w}: the width is kept in the store's prefs (${await readSaved()} vs ${afterKey})`, (await readSaved()) === String(afterKey));
				await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(1500);
				// the panel was open in this chat, and the panel is kept per chat (C-386): it is open again after the reload with no click
				await page.getByTestId('side-panel').waitFor();
				check(`@${w}: after a reload the panel is ${afterKey} wide again`, Math.round((await page.getByTestId('side-panel').boundingBox()).width) === afterKey);
			}
			// the panel is kept per chat (C-386): a page that is not the run chat has a panel of its own (closed until opened), and the run chat's Runs tab must not reach it
			const ensureOpen = async () => { if (!(await page.getByTestId('side-panel').count())) await page.getByTestId('side-panel-toggle').click(); await page.getByTestId('side-panel').waitFor(); };
			for (const [name, row] of [['Home', 'Home'], ['/scheduled', 'Scheduled'], ['a normal chat', 'A plain chat']]) {
				await side(row);
				check(`@${w}: ${name} after the run chat: no Runs tab`, (await pending()) === 0 && (await page.getByTestId('runs-tab').count()) === 0);
				await keysClean(`${name}@${w}`);
				await ensureOpen();
				check(`@${w}: ${name}: its own panel opens empty (no tab), not on the run chat's Runs tab`, (await activeTab()) === '' && (await page.getByTestId('panel-empty').count()) === 1);
				check(`@${w}: ${name}: no horizontal overflow`, await noOverflow());
			}
			// Back walks the same pages: normal chat <- /scheduled <- Home <- run chat (Runs tab selected again)
			await page.goBack(); await settle(); check(`@${w}: Back lands on /scheduled (${await hash()})`, (await hash()) === '#/scheduled');
			await page.goBack(); await settle(); check(`@${w}: Back lands on Home (${await hash()})`, (await hash()) === '#/home');
			await page.goBack(); await settle(); check(`@${w}: Back lands on the run chat (${await hash()})`, (await hash()) === runChat);
			check(`@${w}: back on the run chat the Runs tab is there and selected again`, (await pending()) === 1 && (await activeTab()) === 'runs');
			await page.goForward(); await settle(); check(`@${w}: Forward lands on Home (${await hash()})`, (await hash()) === '#/home');
			await ensureOpen();
			check(`@${w}: Home again: its panel is empty and has no Runs tab`, (await pending()) === 0 && (await activeTab()) === '');
			// close the panel so the next width starts from the same state
			await page.getByRole('button', { name: 'Close the side panel' }).click();
		}
		check(`@${w}: no horizontal overflow`, await noOverflow());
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
