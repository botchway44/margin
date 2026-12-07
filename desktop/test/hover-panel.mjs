// Row hover padding and the resizable Runs panel, in the REAL Electron app, against a THROWAWAY chat store (:8191) and this worktree's UI build,
// which must have been built with the throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8191 npm run build)
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder and
// prefs file, a fake page server on :8192 that answers /health and serves dist.
// Checks at 1440 and 390 (the overlap checks also at 1024 and 768):
//   - hovering a Home job row and a Runs rail row: the fill (the button) has >= 8px between its edge and the first and last child
//   - dragging the Runs panel handle changes its width, an arrow key changes it too, the width is kept in the store's prefs and survives a reload
//   - the header chip does not intersect the close button, the top-right keys, or the rail's own edge; the keys do not lie over the rail
//   - no horizontal overflow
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
		const row = page.locator('[data-testid=job-row] [data-testid=row-open], [data-testid=waiting-row] [data-testid=row-open]').first();
		await row.waitFor({ timeout: 20000 });
		await row.scrollIntoViewIfNeeded();
		await row.hover();
		const g = await gaps(row);
		check(`home@${w}: hovered Scheduled task row has >= 8px each side (left ${g.left}, right ${g.right}) and is >= 44px tall (${g.height})`, g.left >= 8 && g.right >= 8 && g.height >= 44);
		check(`home@${w}: no horizontal overflow`, await noOverflow());
	}

	// -- Runs rail
	for (const [w, h] of [[1440, 900], [1024, 800], [768, 900], [390, 800]]) {
		await size(w, h);
		await go(`#/scheduled/${job.id}`);
		await page.getByTestId('history-run').first().click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		if (w < 1024) { await page.getByTestId('runs-rail-open').waitFor({ timeout: 10000 }); }
		const keys = page.getByTestId('top-right-keys');
		if (w < 1024) {
			const openKey = await page.getByTestId('runs-rail-open').boundingBox();
			const kb = await Promise.all((await keys.locator('button').all()).map((b) => b.boundingBox()));
			check(`rail@${w}: while folded, the "Show runs" key overlaps none of the top-right keys`, kb.every((k) => !hit(openKey, k)));
			await page.getByTestId('runs-rail-open').click();
		}
		const rail = page.getByTestId('runs-rail');
		await rail.waitFor({ timeout: 10000 });
		await page.getByTestId('runs-rail-run').first().waitFor();
		const railBox = await rail.boundingBox();
		const chip = await page.getByTestId('runs-rail-job').boundingBox();
		const close = await page.getByTestId('runs-rail-close').boundingBox();
		const title = await rail.locator('h2').boundingBox();
		const kb = await Promise.all((await keys.locator('button').all()).map((b) => b.boundingBox()));
		check(`rail@${w}: the header chip does not touch the close button, the title or the keys`, !hit(chip, close) && !hit(chip, title) && kb.every((k) => !hit(chip, k)));
		check(`rail@${w}: the top-right keys do not lie over the rail`, kb.every((k) => !hit(k, railBox)));
		check(`rail@${w}: the chip stays inside the rail (right ${Math.round(chip.x + chip.width)} <= ${Math.round(railBox.x + railBox.width)})`, chip.x + chip.width <= railBox.x + railBox.width + 0.5 && chip.x >= railBox.x);
		check(`rail@${w}: no horizontal overflow`, await noOverflow());
		if (w === 1440 || w === 390) {
			const run = page.getByTestId('runs-rail-run').first();
			await run.hover();
			const g = await gaps(run);
			check(`rail@${w}: hovered Runs row has >= 8px each side (left ${g.left}, right ${g.right}) and is >= 44px tall (${g.height})`, g.left >= 8 && g.right >= 8 && g.height >= 44);
		}
		if (w === 1440) {
			const before = (await rail.boundingBox()).width;
			const handle = await page.getByTestId('runs-rail-handle').boundingBox();
			const hx = handle.x + handle.width / 2, hy = handle.y + handle.height / 2;
			await page.mouse.move(hx, hy);
			await page.mouse.down();
			await page.mouse.move(hx - 40, hy, { steps: 4 });
			await page.mouse.move(hx - 90, hy, { steps: 4 });
			await page.mouse.up();
			const dragged = (await rail.boundingBox()).width;
			check(`rail@${w}: dragging the handle left widens the Runs panel (${Math.round(before)} -> ${Math.round(dragged)})`, dragged > before + 60);
			const k0 = await page.getByTestId('runs-rail-handle').getAttribute('aria-valuenow');
			await page.getByTestId('runs-rail-handle').focus();
			await page.keyboard.press('ArrowRight');
			const afterKey = (await rail.boundingBox()).width;
			check(`rail@${w}: ArrowRight on the focused handle narrows it by 24 (${Math.round(dragged)} -> ${Math.round(afterKey)}, valuenow ${k0})`, Math.abs(dragged - afterKey - 24) <= 1);
			const h1 = await page.getByTestId('runs-rail-handle').boundingBox();
			await page.mouse.move(h1.x + 6, h1.y + 300);
			await page.mouse.down();
			await page.mouse.move(h1.x + 600, h1.y + 300, { steps: 3 });
			await page.mouse.up();
			const narrow = (await rail.boundingBox()).width;
			check(`rail@${w}: dragging far right stops at the minimum, 256 (${Math.round(narrow)})`, Math.round(narrow) === 256);
			const h2 = await page.getByTestId('runs-rail-handle').boundingBox();
			await page.mouse.move(h2.x + 6, h2.y + 300);
			await page.mouse.down();
			await page.mouse.move(h2.x - 400, h2.y + 300, { steps: 4 });
			await page.mouse.up();
			const settled = Math.round((await rail.boundingBox()).width);
			const readSaved = () => fetch(STORE + '/api/prefs').then((r) => r.json()).then((j) => j.items?.['LlamaUi.runsRailWidth']).catch(() => null);
			await wait(async () => (await readSaved()) === String(settled));
			const saved = await readSaved();
			check(`rail@${w}: the width is kept in the store's prefs (${saved} vs ${settled})`, saved === String(settled));
			await page.reload();
			await page.waitForLoadState('load');
			await page.getByTestId('runs-rail').waitFor({ timeout: 15000 });
			await page.waitForTimeout(500);
			const reloaded = Math.round((await page.getByTestId('runs-rail').boundingBox()).width);
			check(`rail@${w}: after a reload the Runs panel is ${settled} wide again (is ${reloaded})`, reloaded === settled);
			check(`rail@${w}: localStorage holds no panel width`, !(await page.evaluate(() => Object.keys(localStorage).some((k) => /runs|panel/i.test(k)))));
		}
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
