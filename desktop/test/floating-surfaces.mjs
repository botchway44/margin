// Floating surfaces are SOLID and the Keyboard shortcuts dialog is wide, in the REAL Electron app, THROWAWAY store (:8231), page server (:8232), temp profile.
// The page is served from a copy of ui/apps/chat/dist with the store address rewritten (helpers/page.mjs); build it once with npm run build.
// At 1440 and 390: the "ready for your review" task card over a chat has an opaque fill (alpha 1, no backdrop filter) and a shadow; the shortcuts
// dialog (opened with the key, Cmd+/) is opaque, lists every group, is wide on a desktop (>= 700px, inside the window), lays the groups out in
// two columns at 1440 and one at 390, and never overflows. Cropped pictures of the dialog and of the card over text go to $FLOATING_SHOTS (read them).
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
const dist = pageFor('http://127.0.0.1:8231');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'floating-'));
const STORE = 'http://127.0.0.1:8231';
const UIPORT = 8232;
const UI = `http://127.0.0.1:${UIPORT}`;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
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
await new Promise((r) => ui.listen(UIPORT, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8231', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', path.join(tmp, 'logs'), '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8233', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false));

// tasks in the shape the store keeps them (tasks.json): one per run of the test, so each width starts fresh
const now = Math.floor(Date.now() / 1000);
const QUESTION = 'Which address should I use for the invoice?';
const task = (id, title, extra) => ({ id, title, details: '', status: 'input', note: QUESTION, created: now - 500, updated: now - 400, createdBy: 'assistant', source: 'test', job: null, fromJob: null, fromRun: null, log: [], ...extra });
fs.mkdirSync(path.join(tmp, 'schedule'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'schedule', 'tasks.json'), JSON.stringify([
	task('t-00000001', 'Invoice address (1440)'),
	task('t-00000002', 'Invoice address (390)'),
	task('t-00000003', 'Totals check', { status: 'review', note: 'The totals on page 2 add up to 412.' })
]));
const tasks = async () => (await (await fetch(STORE + '/api/tasks')).json()).tasks;
const byId = async (id) => (await tasks()).find((x) => x.id === id);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`, '--use-mock-keychain'], env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE } });
const SHOTS = process.env.FLOATING_SHOTS || os.tmpdir();
try {
	const page = await app.firstWindow();
	const size = async (width, height) => { await setViewport(app, page, width, height, 500); };
	const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
	// opaque: the fill is not see-through (no alpha channel below 1, not "transparent") and nothing is blurred behind it
	const solid = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); const bg = s.backgroundColor; const blur = s.backdropFilter && s.backdropFilter !== 'none'; const alpha = /\/\s*[\d.]+%?\s*\)|rgba\(/.test(bg) && !/\/\s*1\s*\)|\/\s*100%\s*\)|,\s*1\s*\)/.test(bg); return { bg, blur, alpha: alpha || bg === 'transparent' }; });
	await page.waitForURL(new RegExp(UI.replace(/[.]/g, '\\.')), { timeout: 90000 });

	for (const width of [1440, 390]) {
		await size(width, 900);
		await page.evaluate((h) => { location.hash = h; location.reload(); }, '#/tasks/t-00000003');
		await page.getByTestId('task-discuss-chat').waitFor({ timeout: 20000 });
		await page.getByTestId('task-discuss-chat').click();
		await page.waitForURL(/#\/chat\//, { timeout: 20000 });
		const card = page.getByTestId('task-card');
		await card.waitFor({ timeout: 15000 });
		const c = await solid(card);
		check(`1@${width}: the review card is opaque (${c.bg}), not blurred`, !c.alpha && !c.blur);
		check(`1b@${width}: the card has a shadow`, (await card.evaluate((e) => getComputedStyle(e).boxShadow)) !== 'none');
		check(`1c@${width}: no horizontal overflow in the chat`, await noOverflow());
		const b = await card.boundingBox();
		await page.screenshot({ path: path.join(SHOTS, `card-${width}.png`), clip: { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 90), width: Math.min(b.width + 16, width), height: b.height + 98 } });

		await page.getByTestId('task-card-title').click();
		await page.keyboard.press('Meta+/');
		await page.waitForTimeout(700);
		const dialog = page.getByTestId('shortcuts-dialog');
		await dialog.waitFor({ timeout: 10000 });
		await page.waitForTimeout(600); // it zooms in while it opens
		const d = await dialog.boundingBox();
		const ds = await solid(dialog);
		check(`2@${width}: the shortcuts dialog is opaque (${ds.bg}), not blurred`, !ds.alpha && !ds.blur);
		const groups = await dialog.locator('h3').allInnerTexts();
		check(`2b@${width}: all four groups are listed (${groups.join(', ')})`, ['Go to', 'Chat', 'Side panel', 'App'].every((g) => groups.includes(g)));
		const lefts = await dialog.locator('section').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
		const columns = new Set(lefts.map((x) => Math.round(x / 40))).size;
		const heights = await dialog.getByTestId('shortcuts-column').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
		if (width === 1440) {
			check(`3@1440: the dialog is wide (${Math.round(d.width)}px, 700 to 800) and sits inside the window`, d.width >= 700 && d.width <= 800 && d.x >= 0 && d.x + d.width <= width);
			check(`3b@1440: the groups sit in two columns (left edges ${lefts.join(', ')}) of about equal height (${heights.join(' and ')}px)`, columns === 2 && Math.abs(heights[0] - heights[1]) <= 216);
		} else {
			check(`3@390: the dialog fits the phone (${Math.round(d.width)}px) and the groups are one column (left edges ${lefts.join(', ')})`, d.x >= 0 && d.x + d.width <= width + 1 && columns === 1);
		}
		check(`3c@${width}: no horizontal overflow in the dialog or the page`, (await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)) && (await noOverflow()));
		check(`3d@${width}: every row is inside the dialog (no clipped keys)`, await dialog.locator('li').evaluateAll((els) => { const r = els[0].closest('[data-testid=shortcuts-dialog]').getBoundingClientRect(); return els.every((e) => { const x = e.getBoundingClientRect(); return x.left >= r.left - 1 && x.right <= r.right + 1; }); }));
		await dialog.screenshot({ path: path.join(SHOTS, `dialog-${width}.png`) });
		// dark: the same panels read the same tokens, so they must be opaque there too
		await page.evaluate(() => document.documentElement.classList.add('dark'));
		await page.waitForTimeout(300);
		const dd = await solid(dialog);
		const dc = await solid(card);
		check(`4@${width}: in dark the dialog (${dd.bg}) and the card (${dc.bg}) are opaque and not blurred`, !dd.alpha && !dd.blur && !dc.alpha && !dc.blur);
		await dialog.screenshot({ path: path.join(SHOTS, `dialog-dark-${width}.png`) });
		await page.evaluate(() => document.documentElement.classList.remove('dark'));
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden', timeout: 5000 });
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
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) ? 0 : 1);
}
