// The in-page "needs the newer background service" toast (Restart / Not now) at 1440, 768 and 390 wide, in the REAL app.
// Needs this worktree's UI built against the throwaway store:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:18124 npm run build)
// Throwaway everything: ports 18123 (page server) / 18124 (store with a FAKE older build id), temp profile and data folders.
// The store's /api/updates answer is replaced by a 404 "unknown action", which is exactly what an older store says for a new route.
// Per width: the toast is inside the window, no horizontal overflow, its buttons are at least 44px on touch widths, it does not cover
// the composer or the Back button. Screenshots of the Margin window go to assets/screenshots/ (read them).
import { _electron as electron } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const root = path.resolve(dir, '..');
const dist = path.join(root, 'ui', 'apps', 'chat', 'dist');
const shots = path.join(root, 'assets', 'screenshots');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-stale-toast-'));
const UI = 'http://127.0.0.1:18123';
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const health = async (port) => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json(), () => null);
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };
const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

const storeArgs = [
	'--port', '18124', '--no-sandbox', '--no-schedule', '--traces-url', '', '--db', `${tmp}/c.db`, '--prefs-file', `${tmp}/prefs.json`,
	'--memory-dir', `${tmp}/memory`, '--workspace-file', `${tmp}/workspace.json`, '--episodes-dir', `${tmp}/episodes`, '--notes-dir', `${tmp}/notes`,
	'--log-dir', `${tmp}/logs`, '--chats-dir', `${tmp}/chats`, '--notebook-dir', `${tmp}/notebooks`, '--summarizer-file', `${tmp}/summarizer.json`,
	'--allow-origin', UI
];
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let store;
let app;

try {
	check('ports 18123/18124 are free before the test', !pidOn(18123) && !pidOn(18124));
	await new Promise((r) => ui.listen(18123, '127.0.0.1', r));
	store = spawn('uv', ['run', '-q', 'chatstore', ...storeArgs, '--build-id', 'old000000000'], { cwd: path.join(root, 'store'), stdio: 'ignore', detached: true });
	check('the throwaway store is up (fake older build)', await until(async () => (await health(18124))?.build === 'old000000000'));
	app = await electron.launch({
		executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
		args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(tmp, 'profile-'))}`, '--use-mock-keychain'],
		env: { ...process.env, LLAMA_UI_URL: UI, LLAMA_STORE_URL: 'http://127.0.0.1:18124', MARGIN_STALE_ANSWER: 'later' }
	});
	const page = await app.firstWindow();
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 90000 });
	const size = async (w, h) => {
		await app.evaluate(({ BrowserWindow }, [a, b]) => { const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); win.setMinimumSize(300, 300); win.setContentSize(a, b); }, [w, h]);
		await sleep(600);
	};
	await page.route('**/api/updates*', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"unknown action: updates"}' }));

	for (const theme of ['light', 'dark']) {
		for (const width of [1440, 768, 390]) {
			const tag = `${theme}@${width}`;

			await size(width, 900);
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(() => { location.hash = '#/updates'; location.reload(); });
			const toast = page.getByTestId('stale-toast');
			const shown = await toast.waitFor({ timeout: 25000 }).then(() => true, () => false);

			check(`${tag}: the toast appears when a route is missing in the older store`, shown);
			if (!shown) continue;
			check(`${tag}: the page really is in the ${theme} theme`, (await page.evaluate(() => document.documentElement.classList.contains('dark'))) === (theme === 'dark'));
			await sleep(700); // the enter animation
			const text = await toast.innerText();

			check(`${tag}: plain words, Not now and Restart, no raw error`, /older than this app/i.test(text) && /Restart/.test(text) && /Not now/.test(text) && !/unknown action|404|bad request/i.test(text));
			await page.evaluate(() => { location.hash = '#/'; });
			await sleep(900); // the new-chat page, where the composer is
			const m = await page.evaluate(() => {
				const t = document.querySelector('[data-testid=stale-toast]');
				const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height, w: b.width }; };
				const hit = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
				const composer = document.querySelector('textarea, [role=textbox], [contenteditable=true]');
				const title = t.querySelector('[data-testid=stale-toast-title]');
				const muted = t.querySelector('[data-testid=stale-toast-title]').nextElementSibling;
				const later = box(t.querySelector('[data-testid=stale-toast-later]'));
				const restart = box(t.querySelector('[data-testid=stale-toast-restart]'));
				const tb = box(t);
				const overlapping = ['[data-testid=nav-back]', '[data-testid=nav-forward]', '[data-testid=side-panel-toggle]', '[data-testid=notifications-bell]', '[data-testid=sidebar-toggle]'].filter((q) => hit(tb, box(document.querySelector(q))));
				const red = getComputedStyle(t).color.match(/\d+/g).map(Number);

				return {
					inside: tb.left >= 0 && tb.right <= window.innerWidth && tb.top >= 0 && tb.bottom <= window.innerHeight,
					overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
					composer: !!composer,
					coversComposer: hit(tb, box(composer)),
					overlapping,
					mutedOneLine: muted.getBoundingClientRect().height < 26,
					titleOneLine: title.getBoundingClientRect().height < 26,
					width: tb.w,
					later,
					restart,
					stacked: later && restart ? restart.top === later.top : false,
					belowText: later.top >= title.getBoundingClientRect().bottom,
					notRed: !(red[0] > 150 && red[1] < 90 && red[2] < 90),
					bg: getComputedStyle(t).backgroundColor,
					clipped: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1
				};
			});

			console.log(tag, JSON.stringify({ w: m.width, h: m.restart?.h, bg: m.bg, overlapping: m.overlapping }));
			check(`${tag}: the toast is fully inside the window and no horizontal overflow`, m.inside && !m.overflow);
			check(`${tag}: nothing is clipped`, !m.clipped);
			check(`${tag}: the title is one line`, m.titleOneLine);
			check(`${tag}: the muted line is one line`, m.mutedOneLine);
			check(`${tag}: wide enough to read (>= 360px) and not wider than 480px`, m.width >= (width === 390 ? 340 : 360) && m.width <= 480);
			check(`${tag}: neutral, not the red failure style`, m.notRed);
			check(`${tag}: Restart is on the right of Not now`, m.restart.left > m.later.right - 1);
			if (width === 390) check(`${tag}: the buttons sit below the text, full width, at least 44px`, m.belowText && m.later.h >= 44 && m.restart.h >= 44 && m.later.w + m.restart.w > m.width * 0.8);
			else check(`${tag}: the buttons sit beside the text${width < 1024 ? ' and are at least 44px tall' : ''}`, !m.belowText && (width >= 1024 || (m.later.h >= 44 && m.restart.h >= 44)));
			check(`${tag}: it does not cover the composer`, m.composer && !m.coversComposer);
			check(`${tag}: it does not cover Back, Forward, the bell or the panel toggle`, m.overlapping.length === 0);
			fs.mkdirSync(shots, { recursive: true });
			await page.screenshot({ path: path.join(shots, `stale-toast-${theme}-${width}.png`) });
		}
	}

	// the buttons really work: Not now closes it, and does not bring it back
	await size(1440, 900);
	await page.getByTestId('stale-toast-later').click();
	check('Not now closes the toast', await until(async () => (await page.getByTestId('stale-toast').count()) === 0, 5000));
} finally {
	await app?.close().catch(() => {});
	await new Promise((r) => ui.close(r));
	const p = pidOn(18124);

	if (p) try { process.kill(p, 'SIGTERM'); } catch {}
	if (store) try { process.kill(-store.pid, 'SIGTERM'); } catch {}
	await sleep(1500);
	fs.rmSync(tmp, { recursive: true, force: true });
}
check('everything started here is stopped', !pidOn(18123) && !pidOn(18124));
process.exit(results.every(Boolean) ? 0 : 1);
