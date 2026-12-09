// Dialog close X and Home status chip, in the REAL Electron app, against a THROWAWAY store (:8211) and this worktree's UI build, built with the
// throwaway store baked in:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:8211 npm run build)   (fake page server on :8212).
// The live store (:8124), llama-server (:8123) and ~/Library/Application Support/Margin* are never touched: temp profile, temp store folder.
// Checks at 1440 and 390: the close X of the Edit task dialog (and, at 1440 where Settings is a dialog, Settings) lies fully inside the dialog box
// with >= 12px inset, is not clipped by the window, is >= 44px, is labelled "Close", and the title does not run under it; Escape closes.
// Home rows with a status chip: the chip's right edge is within 16px of the row's trailing open-caret (the last thing in the row) and its centre is in the row's middle third (1440);
// rows stay >= 44px; no horizontal overflow.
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
const dist = pageFor('http://127.0.0.1:8211');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-chip-'));
const STORE = 'http://127.0.0.1:8211';
const UIPORT = 8212;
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
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8211', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', prefsFile, '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8213', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));


const approvalJob = (await post('/api/schedule/create', { name: 'Email check every weekday morning before standup', prompt: 'Read my unread mail and tell me what needs a reply today.', schedule: '52 8 * * *', report: 'always' })).job;
const activeJob = (await post('/api/schedule/create', { name: 'Weekly note', prompt: 'Write me a short note.', schedule: '0 9 * * 1' })).job;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await setViewport(app, page, width, height, 500); };
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	await app.evaluate(() => { global.__desktop.scheduleJobs.setConfirm(async () => true); });
	await app.evaluate((_, i) => global.__desktop.scheduleJobs.run('approve', { id: i }), activeJob.id);
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	const go = async (hash) => { await page.evaluate((h) => { location.hash = h; location.reload(); }, hash); await page.waitForLoadState('load'); await page.waitForTimeout(1500); };

	const closeChecks = async (label, dialog, w) => {
		const close = dialog.getByRole('button', { name: 'Close' }).first();
		await close.waitFor({ timeout: 10000 });
		await page.waitForTimeout(500); // the dialog zooms in while it opens
		const box = await close.boundingBox();
		const d = await dialog.boundingBox();
		const vw = await page.evaluate(() => window.innerWidth);
		const inset = Math.min(box.x - d.x, d.x + d.width - (box.x + box.width), box.y - d.y);
		check(`${label}@${w}: the X is inside the dialog with >= 12px inset (inset ${Math.round(inset)})`, inset >= 12);
		check(`${label}@${w}: the X is not clipped by the window`, box.x >= 0 && box.x + box.width <= vw && box.y >= 0);
		check(`${label}@${w}: the X hit area is >= 44px (${Math.round(box.width)}x${Math.round(box.height)})`, box.width >= 43.5 && box.height >= 43.5);
		// the title's text, not its (full width) box
		const title = await dialog.locator('[data-slot=dialog-title]').first().evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
		check(`${label}@${w}: the title does not run under the X`, !(title.x < box.x + box.width && box.x < title.x + title.width && title.y < box.y + box.height && box.y < title.y + title.height));
	};

	for (const [w, h] of [[1440, 900], [390, 800]]) {
		await size(w, h);
		await go(`#/scheduled/${approvalJob.id}`);
		await page.getByTestId('edit-job').click();
		const dlg = page.getByTestId('job-edit-dialog');
		await dlg.waitFor();
		await closeChecks('edit-task', dlg, w);
		check(`edit-task@${w}: no horizontal overflow`, await noOverflow());
		await dlg.getByRole('button', { name: 'Close' }).first().click();
		await dlg.waitFor({ state: 'detached', timeout: 10000 });
		check(`edit-task@${w}: clicking the X closes it`, true);
		await page.getByTestId('edit-job').click();
		await dlg.waitFor();
		await page.keyboard.press('Escape');
		await dlg.waitFor({ state: 'detached', timeout: 10000 });
		check(`edit-task@${w}: Escape closes it`, true);
	}

	await size(1440, 900);
	await go('#/home');
	await page.getByRole('button', { name: 'Settings' }).first().click();
	const settings = page.locator('[data-slot=dialog-content]').filter({ has: page.locator('[data-slot=dialog-title]', { hasText: 'Settings' }) }).first();
	await settings.waitFor({ timeout: 10000 });
	await closeChecks('settings', settings, 1440);
	await page.keyboard.press('Escape');
	await settings.waitFor({ state: 'detached', timeout: 10000 });

	for (const [w, h] of [[1440, 900], [390, 800]]) {
		await size(w, h);
		await go('#/home');
		const fold = page.getByTestId('home-fold-scheduled');
		await fold.waitFor({ timeout: 20000 });
		if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
		await page.locator('[data-testid=job-row] [data-testid=row-open]').first().waitFor({ timeout: 20000 });
		for (const sel of ['job-row']) {
			const wrap = page.getByTestId(sel).first();
			await wrap.scrollIntoViewIfNeeded();
			const row = await wrap.getByTestId('row-open').boundingBox();
			const chip = await wrap.getByTestId('row-status').boundingBox();
			// the row ends with its open-caret (data-testid=row-affordance, one shared row treatment): the chip sits right before it
			const caret = await wrap.getByTestId('row-affordance').boundingBox();
			const gap = caret.x - (chip.x + chip.width);
			check(`home@${w} ${sel}: the caret is the row's last element, inside the row`, caret.x + caret.width <= row.x + row.width + 0.5 && caret.x > chip.x + chip.width);
			const mid = (chip.y + chip.height / 2 - row.y) / row.height;
			check(`home@${w} ${sel}: the chip's right edge is within 16px of the row's open-caret (${Math.round(gap)}px)`, gap >= 0 && gap <= 16);
			if (w === 1440) check(`home@${w} ${sel}: the chip is centred in the row's middle third (${mid.toFixed(2)})`, mid >= 1 / 3 && mid <= 2 / 3);
			check(`home@${w} ${sel}: the row is >= 44px tall (${Math.round(row.height)})`, row.height >= 43.5);
			if (w === 1440) check(`home@${w} ${sel}: the row is one line of text tall at most 72px (${Math.round(row.height)})`, row.height <= 72);
		}
		check(`home@${w}: no horizontal overflow`, await noOverflow());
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
