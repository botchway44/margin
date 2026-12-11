// The Model activity dialog does not repaint the whole window 60 times a second for a chart nobody can see (2026-12-11: the window
// flickered while it was open). A PRODUCTION build of the chat page (ui/apps/chat/dist, copied with the store address rewritten, helpers/page.mjs)
// is served by a throwaway mock store on :8199 (never the real store) whose /api/model/activity answers 400 points that never change.
// Headless Chromium counts requestAnimationFrame calls over 3 s on the Systems page, then with the dialog open, at 1440 and 390:
//   - covered chart: while the dialog is open the page behind it has no live canvas (state), and the frame rate is at most one chart's loop (the library draws a visible chart every frame, constant data or not; the dialog's own chart keeps that);
//   - the scrim has no backdrop filter; after closing, the chart behind is back (a canvas again).
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/model-activity-frames.mjs   (needs playwright-core from ui/apps/chat/node_modules)
import { pageFor } from './helpers/page.mjs';
import { chromium } from '../../ui/apps/chat/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = 8199;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const dist = pageFor(ORIGIN);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const json = (res, body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

const server = http.createServer((req, res) => {
	const url = new URL(req.url, 'http://x');

	if (url.pathname === '/api/model/activity') {
		const end = Math.floor(Date.now() / 1000);
		// 400 points, values that never change
		return json(res, { reachable: true, gaps: [], points: Array.from({ length: 400 }, (_, i) => ({ t: end - 399 + i, wrote: 12, read: 4, context: 0.3 })) });
	}
	if (url.pathname === '/health') return json(res, { status: 'ok' });
	if (url.pathname === '/slots') return json(res, []);
	const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);

	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	// every other store call: an empty answer in the shape of a page of a table
	json(res, { items: [], nextCursor: null, hasMore: false, tasks: [], workspaces: [] });
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// the browser Playwright installed (a newer Playwright than this folder's may have fetched a different build): the newest headless shell
const shells = path.join(os.homedir(), 'Library/Caches/ms-playwright');
const found = fs.existsSync(shells) ? fs.readdirSync(shells).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse().map((d) => path.join(shells, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')).find((p) => fs.existsSync(p)) : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || found });

try {
	for (const width of [1440, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 900 } });

		await page.addInitScript(() => {
			window.__frames = 0;
			const raf = window.requestAnimationFrame.bind(window);

			window.requestAnimationFrame = (cb) => raf((t) => { window.__frames += 1; cb(t); });
		});
		page.on('pageerror', (e) => console.log('pageerror', e.message));
		await page.goto(`${ORIGIN}/#/systems`);
		await page.getByTestId('glance-live').waitFor({ timeout: 30000 });
		await page.waitForTimeout(1500);
		const canvases = () => page.evaluate(() => document.querySelectorAll('canvas').length);
		const frames = async (ms) => { const a = await page.evaluate(() => window.__frames); await page.waitForTimeout(ms); return ((await page.evaluate(() => window.__frames)) - a) / (ms / 1000); };

		check(`1@${width}: the Systems page chart is drawing (${await canvases()} canvas)`, (await canvases()) === 1);
		const before = await frames(3000);

		console.log(`   systems page alone: ${before.toFixed(0)} rAF/s`);
		await page.getByTestId('activity-expand').click();
		await page.getByTestId('model-activity-dialog').waitFor({ timeout: 10000 });
		await page.waitForTimeout(1500); // the dialog's own chart loads and the open animation ends
		const open = await frames(3000);
		const n = await canvases();
		const scrim = await page.locator('[data-slot="dialog-overlay"]').evaluate((e) => getComputedStyle(e).backdropFilter);

		console.log(`   dialog open: ${open.toFixed(0)} rAF/s, ${n} canvas`);
		check(`2@${width}: with the dialog open only its own chart is live (state: ${n} canvas, not 2)`, n === 1);
		check(`3@${width}: the covered page adds no frame loop (${open.toFixed(0)}/s with the dialog open, ${before.toFixed(0)}/s for one chart alone; limit 1.25x)`, open <= before * 1.25);
		check(`4@${width}: the scrim has no backdrop filter (${scrim})`, scrim === 'none');
		check(`5@${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		await page.keyboard.press('Escape');
		await page.getByTestId('model-activity-dialog').waitFor({ state: 'hidden', timeout: 5000 });
		await page.waitForTimeout(800);
		check(`6@${width}: after closing, the chart behind is drawing again (${await canvases()} canvas)`, (await canvases()) === 1);
		await page.close();
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await browser.close();
	server.close();
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) && results.length > 0 ? 0 : 1);
