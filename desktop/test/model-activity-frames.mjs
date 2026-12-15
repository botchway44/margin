// The Model activity page does not repaint the whole window 60 times a second for a chart nobody can see (2026-12-11: the window
// flickered while a dialog was open over the chart). A PRODUCTION build of the chat page (ui/apps/chat/dist, copied with the store address rewritten, helpers/page.mjs)
// is served by a throwaway mock store on :8199 (never the real store) whose /api/model/activity answers 400 points that never change.
// Headless Chromium counts requestAnimationFrame calls over 3 s on the Model activity page (opened from Systems), then with a real modal
// (the shortcuts list, Cmd+/) open over it, at 1440 and 390:
//   - the page's chart is drawing (one canvas); covered chart: while a modal is open the chart behind it has no live canvas (state) and no frame loop;
//   - the scrim has no backdrop filter; after closing, the chart is back (a canvas again).
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/model-activity-frames.mjs   (needs the Playwright Chromium; helpers/launch.mjs launchChromium)
import { pageFor } from './helpers/page.mjs';
import { launchChromium } from './helpers/launch.mjs';
import fs from 'node:fs';
import http from 'node:http';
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

const browser = await launchChromium();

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
		const canvases = () => page.evaluate(() => document.querySelectorAll('canvas').length);
		const frames = async (ms) => { const a = await page.evaluate(() => window.__frames); await page.waitForTimeout(ms); return ((await page.evaluate(() => window.__frames)) - a) / (ms / 1000); };

		await page.getByTestId('activity-expand').click();
		await page.getByTestId('model-activity-page').waitFor({ timeout: 10000 });
		await page.waitForTimeout(1500);
		check(`1@${width}: the page's chart is drawing (${await canvases()} canvas)`, (await canvases()) === 1);
		const before = await frames(3000);

		console.log(`   page alone: ${before.toFixed(0)} rAF/s`);
		await page.keyboard.press('Meta+/');
		await page.getByTestId('shortcuts-dialog').waitFor({ timeout: 10000 });
		await page.waitForTimeout(1500);
		const open = await frames(3000);
		const n = await canvases();
		const scrim = await page.locator('[data-slot="dialog-overlay"]').evaluate((e) => getComputedStyle(e).backdropFilter);

		console.log(`   modal open: ${open.toFixed(0)} rAF/s, ${n} canvas`);
		check(`2@${width}: with a modal open the covered chart is not live (state: ${n} canvas)`, n === 0);
		check(`3@${width}: the covered chart adds no frame loop (${open.toFixed(0)}/s with the modal open, ${before.toFixed(0)}/s for the chart alone; limit 0.25x)`, open <= before * 0.25);
		check(`4@${width}: the scrim has no backdrop filter (${scrim})`, scrim === 'none');
		check(`5@${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
		await page.keyboard.press('Escape');
		await page.getByTestId('shortcuts-dialog').waitFor({ state: 'hidden', timeout: 5000 });
		await page.waitForTimeout(800);
		check(`6@${width}: after closing, the chart is drawing again (${await canvases()} canvas)`, (await canvases()) === 1);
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
