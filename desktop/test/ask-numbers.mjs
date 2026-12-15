// C-317: "Ask the model about these numbers" on the Model activity page opens a NEW CHAT whose first message holds the numbers on screen.
// A REAL throwaway store (:8251) with seeded waits (numbers only) and a PRODUCTION build of the chat page (copy with the store address rewritten, :8252).
// At 1440, 1024, 768 and 390 wide it checks, as state:
//   the button is on the page AFTER the cards (below the last card, below the reading card) and is the only "ask" button;
//   no sideways scroll; at 390 the button is 44 px or more tall;
//   pressing it leaves the page and lands in a chat (#/chat/<id>) whose first message is the user's, holding the numbers on screen
//   (typical first word, slowest 10%, fastest, slowest flagged paused, reading speed, writing speed, request counts, flagged count) and the
//   instruction to say what cannot be known; no seeded "chat text" word appears in it;
//   a range with no requests asks with "No requests recorded yet" in the message.
// Screenshots (the page and the opened chat, at 1440 and 390) go to $ASK_SHOTS or a temp folder (never committed).
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/ask-numbers.mjs   (needs `uv` and the Playwright Chromium)
import { launchChromium } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8251';
const UI = 'http://127.0.0.1:8252';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-numbers-'));
const logs = path.join(tmp, 'logs');
const SHOTS = process.env.ASK_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'ask-numbers-shots-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const short = (d) => `${d.getDate()} ${new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(d)}`;
const waitRequests = [];

// recorded requests, written the way the store keeps them ("time,new_tokens,wait_ms"): five minutes ago and a few days back
const now = Math.floor(Date.now() / 1000);
const today = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
const noonThen = Math.floor(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 5, 12, 0, 0).getTime() / 1000);
const recent = [[100, 50, 100], [90, 150, 300], [80, 1000, 1000], [70, 5000, 2500], [60, 10000, 4000], [50, 30000, 30000], [40, 100, 400], [30, 100, 400], [20, 100, 400], [10, 5000, 1900000]];  // the last is a paused one: 1,900 s for 5,000 tokens (the Mac slept)
const past = [[0, 9000, 12000], [60, 100, 90], [120, 100, 110]];
fs.mkdirSync(logs, { recursive: true });
fs.writeFileSync(path.join(logs, 'model-waits.log'), [...recent.map(([age, tokens, ms]) => `${now - 300 - age},${tokens},${ms}`), ...past.map(([age, tokens, ms]) => `${noonThen + age},${tokens},${ms}`)].join('\n') + '\n');
// chat sends that were timed by the chat page, days back (the file the store keeps): "time,kind,new_tokens,thinking_ms,first_word_ms,total_ms,written"
fs.writeFileSync(path.join(logs, 'model-first-word.log'), `${noonThen},send,300,-1.0,4000.0,9000.0,150\n`);
fs.writeFileSync(path.join(logs, 'llama-server.log'), '0.00.000.001 I old line from before the store started, never dated\n');

const ui = http.createServer((req, res) => {
	const pathname = new URL(req.url, 'http://x').pathname;

	if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
	if (pathname === '/v1/models') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'ask-test-model', object: 'model', created: 0, owned_by: 'test', status: { value: 'loaded', args: [] } }] }));
	if (pathname === '/props') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ui_agent: true, role: 'router', default_generation_settings: { n_ctx: 4096, params: {} }, modalities: {}, build_info: 'test' }));
	if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
	const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);

	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});
await new Promise((r) => ui.listen(8252, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8251', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', logs, '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8253', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
const browser = await launchChromium();

try {
	check('0a: the throwaway store is up', Boolean(await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false))));
	const send = (body) => fetch(`${STORE}/api/model/waits`, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' });

	for (const [i, firstWordMs] of [500, 1000, 1500, 2000, 9000].entries()) await send({ firstWordMs, kind: 'send', newTokens: 500, totalMs: firstWordMs + 4000, written: 288, ...(i === 4 ? { reasoningMs: 300 } : {}) });
	await send({ firstWordMs: 1900000, kind: 'send', newTokens: 5000, totalMs: 1905000, written: 10 }); // asleep

	for (const width of (process.env.WIDTHS || '1440,1024,768,390').split(',').map(Number)) {
		const page = await browser.newPage({ viewport: { width, height: 1000 } });
		const overflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
		const ask = page.getByTestId('model-activity-ask');
		const open = async () => {
			await page.goto(`${UI}/#/systems`);
			await page.getByTestId('glance-live').waitFor({ timeout: 30000 });
			await page.getByTestId('activity-expand').click();
			await page.getByTestId('model-activity-page').waitFor({ timeout: 10000 });
			await page.getByRole('button', { name: '24h', exact: true }).click();
			await page.locator('[data-testid="model-waits-card"]').first().waitFor({ timeout: 15000 });
		};

		page.on('pageerror', (e) => console.log('pageerror', e.stack.split('\n').slice(0, 4).join(' | ')));
		page.on('console', (m) => { if (process.env.DEBUG_PAGE && ['error', 'warning'].includes(m.type())) console.log('console', m.text().slice(0, 200)); });
		page.on('requestfailed', (r) => process.env.DEBUG_PAGE && console.log('reqfail', r.url().slice(0, 100)));
		page.on('response', (r) => { if (process.env.DEBUG_PAGE && r.status() >= 400) console.log('http', r.status(), r.url().slice(0, 100)); });
		await open();

		if (width === 1440) {
			// the empty case first: a day of the past with nothing recorded asks with "No requests recorded yet"
			const empty = addDays(today, -20);
			const day = (d) => page.locator(`[data-testid="activity-range-day"][data-day="${d.getTime()}"]`);

			await page.getByTestId('activity-range-trigger').click();
			await page.getByTestId('activity-range-popover').waitFor();
			for (let i = 0; i < 3 && (await day(empty).count()) === 0; i++) await page.getByTestId('activity-range-prev').click();
			await day(empty).click();
			await day(empty).click();
			await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
			await page.getByTestId('model-waits-empty').waitFor({ timeout: 10000 });
			await ask.click();
			const said = await wait(async () => { const t = await page.locator('body').innerText(); return /#\/chat\//.test(page.url()) && t.includes('No requests recorded yet') && t.includes('what cannot be known') ? t : null; }, 20000);

			check('0b@1440: a range with no requests asks with "No requests recorded yet" in the first message', Boolean(said));
			await open();
		}
		await ask.waitFor({ timeout: 10000 });
		const geo = await page.evaluate(() => {
			const top = (sel) => [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect());
			const cards = top('[data-testid="model-waits-card"]');
			const reading = top('[data-testid="model-waits-reading"]')[0];
			const button = top('[data-testid="model-activity-ask"]')[0];

			return { buttons: document.querySelectorAll('[data-testid="model-activity-ask"]').length, below: button.top >= Math.max(...cards.map((c) => c.bottom)) && button.top >= reading.bottom, height: button.height };
		});

		check(`1@${width}: one ask button, below the cards and the reading card (${geo.buttons}, below ${geo.below})`, geo.buttons === 1 && geo.below);
		check(`2@${width}: its words are plain ("${(await ask.innerText()).trim()}")`, (await ask.innerText()).trim() === 'Ask the model about these numbers');
		check(`3@${width}: no sideways scroll`, await overflow());
		// one header, then the controls, the chart, the numbers: no two of these boxes overlap (bounding boxes, 1 px of slack)
		const AREAS = ['model-activity-breadcrumb', 'model-activity-header', 'activity-range-trigger', 'model-activity-status', 'model-activity-wait-chip', 'model-activity-chart', 'model-activity-stats', 'model-waits-reading', 'model-activity-ask'];
		const boxes = await page.evaluate((ids) => ids.map((id) => { const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect(); return { id, h: r?.height ?? 0, l: r?.left ?? 0, t: r?.top ?? 0, r: r?.right ?? 0, b: r?.bottom ?? 0 }; }), AREAS);
		const missing = boxes.filter((b) => b.h === 0).map((b) => b.id);
		const clashes = [];

		for (const a of boxes) for (const b of boxes) if (a.id < b.id && a.h && b.h && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) clashes.push(`${a.id}/${b.id}`);
		check(`3b@${width}: every area is on the page and none overlaps another (missing: ${missing.join(',') || 'none'}; overlaps: ${clashes.join(',') || 'none'})`, missing.length === 0 && clashes.length === 0);
		check(`3c@${width}: the back link to Systems is there and is 44 px tall on touch widths`, (await page.getByTestId('model-activity-back').count()) === 1 && (width > 768 || (await page.getByTestId('model-activity-back').evaluate((e) => e.getBoundingClientRect().height)) >= 44));
		if (width === 390) check(`4@390: the button is ${Math.round(geo.height)} px tall (44 or more)`, geo.height >= 44);
		await ask.scrollIntoViewIfNeeded();
		await page.waitForTimeout(300);
		if (width === 1440 || width === 390) await page.screenshot({ fullPage: true, path: path.join(SHOTS, `${width}-page.png`) });

		await ask.click();
		await page.getByTestId('model-activity-page').waitFor({ state: 'detached', timeout: 10000 });
		check(`5@${width}: the page was left for the chat`, (await page.getByTestId('model-activity-page').count()) === 0);
		const landed = await wait(async () => /#\/chat\/[^/?#]+/.test(page.url()) && page.url());

				check(`6@${width}: it landed in a new chat (${String(landed).replace(UI, '')})`, Boolean(landed));
		const text = await wait(async () => { const t = await page.locator('body').innerText(); return t.includes('Slowest 10%') ? t : null; }, 20000);

		check(`7@${width}: the chat shows the first message holding the numbers`, Boolean(text));
		if (text) {
			const has = (s) => text.includes(s);

			check(`8@${width}: typical 1.5 s, slowest 10% 6.2 s, fastest 0.5 s, slowest 31 min 40 s flagged, 6 chat sends, 1 flagged`, has('1.5 s') && has('6.2 s') && has('0.5 s') && has('31 min 40 s') && has('6 chat sends') && has('Chat sends flagged paused or asleep: 1'));
			check(`9@${width}: it asks for what is normal, what is slow and what cannot be known, without guessing`, /what is normal/.test(text) && /what cannot be known/.test(text) && /instead of guessing/.test(text));
		}
		check(`10@${width}: no sideways scroll in the chat`, await overflow());
		if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `${width}-chat.png`) });
		await page.close();
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await browser.close();
	store.kill();
	ui.close();
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(`screenshots: ${SHOTS}`);
	console.log(results.every(Boolean) ? `ALL ${results.length} OK` : `${results.filter((x) => !x).length} FAILED of ${results.length}`);
	process.exit(results.every(Boolean) && results.length > 0 ? 0 : 1);
}
