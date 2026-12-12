// C-316: the wait before the answer starts and the reading speed, in the Model activity dialog. A REAL throwaway store (:8241) that
// records waits from a llama-server log we write into its temp log folder, and a PRODUCTION build of the chat page (copy with the store
// address rewritten, :8242). Nothing of the person's data is touched. At 1440, 1024, 768 and 390 wide it checks, as state:
//   the recorder is live: a timing line appended to the log (with made-up chat words beside it) is recorded and no text reaches model-waits.log;
//   three cards (fastest reading, typical wait, slowest wait with the time it happened) with the numbers the seeded requests give; one seeded request is a
//   1,900 s wait for 5,000 tokens (asleep): it is the slowest wait, flagged, and typical and slowest 10% stay as if it were not there;
//   the split by prompt size is NOT in the page until the button is pressed, then shows the five sizes with their counts;
//   picking a past range in the dialog's date picker changes the numbers (the store was asked for that range); a range with no requests says
//   "No requests recorded yet"; no sideways scroll; at 390 every button is 44 px or more.
// Screenshots (the dialog, closed and split open) go to $WAITS_SHOTS or a temp folder.
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/model-waits.mjs   (needs `uv` and the Playwright Chromium)
import { launchChromium } from './helpers/launch.mjs';
import { pageFor } from './helpers/page.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const storeDir = path.resolve(dir, '../store');
const STORE = 'http://127.0.0.1:8241';
const UI = 'http://127.0.0.1:8242';
const dist = pageFor(STORE);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'model-waits-'));
const logs = path.join(tmp, 'logs');
const SHOTS = process.env.WAITS_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'model-waits-shots-'));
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
fs.writeFileSync(path.join(logs, 'llama-server.log'), '0.00.000.001 I old line from before the store started, never dated\n');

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
await new Promise((r) => ui.listen(8242, '127.0.0.1', r));
const store = spawn('uv', ['run', '-q', 'chatstore', '--port', '8241', '--db', path.join(tmp, 'chats.db'), '--schedule-dir', path.join(tmp, 'schedule'), '--no-sandbox', '--prefs-file', path.join(tmp, 'prefs.json'), '--log-dir', logs, '--notebook-dir', path.join(tmp, 'notebooks'), '--chats-dir', path.join(tmp, 'chats'), '--notes-dir', path.join(tmp, 'notes'), '--episodes-dir', path.join(tmp, 'episodes'), '--summarizer-file', path.join(tmp, 'summarizer.json'), '--workspace-file', path.join(tmp, 'workspace.json'), '--memory-dir', path.join(tmp, 'memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:8243', '--allow-origin', UI], { cwd: storeDir, stdio: 'ignore' });
const browser = await launchChromium();

try {
	check('0a: the throwaway store is up', Boolean(await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false))));

	// the positive control: a real timing line, with made-up chat words beside it, appended to the log while the store runs
	const SECRET = 'MADE-UP-PRIVATE-WORDS';
	fs.appendFileSync(path.join(logs, 'llama-server.log'), `${SECRET} the user asked something\n1.39.773.395 I slot print_timing: id  0 | task 12 | prompt eval time =      182.30 ms /    46 tokens (    3.96 ms per token,   252.31 tokens per second)\nsrv ${SECRET}\n`);
	const total = async () => (await (await fetch(`${STORE}/api/model/waits?window=86400`)).json()).count;
	const got = await wait(async () => (await total()) === recent.length + 1);

	check(`0b: the appended timing line was recorded (${await total()} requests in the last day: ${recent.length} seeded + 1)`, Boolean(got));
	check('0c: the old undated line was not guessed, and no text was stored (only numbers in model-waits.log)', !/[A-Za-z]/.test(fs.readFileSync(path.join(logs, 'model-waits.log'), 'utf8')));

	for (const width of [1440, 1024, 768, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 1000 } });
		const overflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
		const cards = () => page.locator('[data-testid="model-waits-card"]');
		const text = (id) => page.locator(`[data-testid="model-waits-card"][data-card="${id}"]`).innerText();
		const label = () => page.getByTestId('activity-range-label').textContent();

		page.on('pageerror', (e) => console.log('pageerror', e.message));
		page.on('request', (r) => { if (r.url().includes('/api/model/waits')) waitRequests.push(new URL(r.url()).searchParams); });
		await page.goto(`${UI}/#/systems`);
		await page.getByTestId('glance-live').waitFor({ timeout: 30000 });
		await page.getByTestId('activity-expand').click();
		await page.getByTestId('model-activity-dialog').waitFor({ timeout: 10000 });
		await page.getByRole('button', { name: '24h', exact: true }).click();
		await cards().first().waitFor({ timeout: 15000 });

		check(`1@${width}: three cards are shown (${await cards().count()})`, (await cards().count()) === 3);
		const [fast, typical, slow] = await Promise.all([text('reading'), text('typical'), text('slowest')]);

		check(`2@${width}: fastest reading is 2,500 tok/s with typical 500 ("${fast.replace(/\n/g, ' | ')}")`, fast.includes('2,500 tok/s') && fast.includes('Typical 500 tok/s'));
		check(`3@${width}: typical wait is 0.4 s, slowest 10% is 6.6 s ("${typical.replace(/\n/g, ' | ')}")`, typical.includes('0.4 s') && typical.includes('Slowest 10%: 6.6 s'));
		check(`4@${width}: slowest wait is the paused 31 min 40 s, flagged, with the time it happened and its size (the typical numbers above ignore it) ("${slow.replace(/\n/g, ' | ')}")`, slow.includes('31 min 40 s') && /\d{1,2}:\d{2}/.test(slow) && slow.includes('5,000 tokens') && slow.includes('paused or asleep'));
		check(`5@${width}: the split by prompt size is not in the page until it is asked for`, (await page.getByTestId('model-waits-split').count()) === 0 && (await page.getByTestId('model-waits-size').count()) === 0);
		check(`6@${width}: no sideways scroll`, await overflow());

		const toggle = page.getByTestId('model-waits-split-toggle');

		await toggle.scrollIntoViewIfNeeded();
		await page.waitForTimeout(300);
		await page.getByTestId('model-activity-dialog').screenshot({ path: path.join(SHOTS, `${width}-dialog.png`) });
		const box = await toggle.boundingBox();

		if (width === 390) check(`7@390: the split button is ${Math.round(box.height)} px tall (44 or more)`, box.height >= 44);
		await toggle.click();
		await page.getByTestId('model-waits-split').waitFor();
		const sizes = await page.getByTestId('model-waits-size').evaluateAll((els) => els.map((e) => [e.getAttribute('data-size'), e.textContent.replace(/\s+/g, ' ').trim()]));

		check(`8@${width}: the split opened on click with the five sizes (${sizes.map((s) => s[0]).join(', ')}) and their counts`, sizes.length === 5 && sizes[0][1].includes('(6 requests)') && sizes[4][1].includes('(1 request)') && sizes[4][1].includes('slowest 30 s') && sizes[2][1].includes('(2 requests)') && sizes[2][1].includes('(paused or asleep)'));
		check(`9@${width}: still no sideways scroll with the split open, and aria-expanded is true`, (await overflow()) && (await toggle.getAttribute('aria-expanded')) === 'true');
		await toggle.scrollIntoViewIfNeeded();
		await page.waitForTimeout(300);
		await page.getByTestId('model-activity-dialog').screenshot({ path: path.join(SHOTS, `${width}-split.png`) });

		// the date picker drives these numbers: a range of days back that holds the three older requests
		const first = addDays(today, -6);
		const last = addDays(today, -3);
		const day = (d) => page.locator(`[data-testid="activity-range-day"][data-day="${d.getTime()}"]`);
		const goTo = async (d) => { for (let i = 0; i < 3 && (await day(d).count()) === 0; i++) await page.getByTestId(d < today ? 'activity-range-prev' : 'activity-range-next').click(); };

		await page.getByTestId('activity-range-trigger').click();
		await page.getByTestId('activity-range-popover').waitFor();
		await goTo(first);
		await day(first).click();
		await goTo(last);
		await day(last).click();
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		await wait(async () => (await page.locator('[data-testid="model-waits-card"][data-card="slowest"]').innerText().catch(() => '')).includes('12 s'));
		const asked = waitRequests.at(-1);
		const span = (addDays(last, 1).getTime() - first.getTime()) / 1000;
		const pastSlow = await text('slowest');

		check(`10@${width}: the range ${await label()} was asked for from the store (window ${asked.get('window')}, wanted about ${span}), and the slowest wait is now 12 s on ${short(addDays(today, -5))} ("${pastSlow.replace(/\n/g, ' | ')}")`, Math.abs(Number(asked.get('window')) - span) <= 3700 && asked.has('end') && pastSlow.includes('12 s') && pastSlow.includes(short(addDays(today, -5))) && pastSlow.includes('9,000 tokens'));
		check(`11@${width}: the split is still open and was recounted for that range`, (await page.getByTestId('model-waits-size').count()) === 5 && (await page.locator('[data-size="over-20k"]').innerText()).includes('none'));

		// a range with no requests
		const empty = addDays(today, -20);

		await page.getByTestId('activity-range-trigger').click();
		await page.getByTestId('activity-range-popover').waitFor();
		for (let i = 0; i < 3 && (await day(empty).count()) === 0; i++) await page.getByTestId('activity-range-prev').click();
		await day(empty).click();
		await day(empty).click();
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		await page.getByTestId('model-waits-empty').waitFor({ timeout: 10000 });
		check(`12@${width}: a range with no requests says "${await page.getByTestId('model-waits-empty').innerText()}", with no cards and no split button`, (await page.getByTestId('model-waits-empty').innerText()) === 'No requests recorded yet' && (await cards().count()) === 0 && (await toggle.count()) === 0);
		check(`13@${width}: no sideways scroll on the empty state`, await overflow());
		if (width === 390) await page.screenshot({ path: path.join(SHOTS, '390-empty.png') });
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
