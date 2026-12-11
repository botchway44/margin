// C-280: the date-range picker of the Model activity dialog, in a real browser, on a PRODUCTION build of the chat page served with the
// store address rewritten to a throwaway mock store on :8196 (never the real store; made-up data). At 1440 and 390 wide it checks, as state:
//   the calendar opens inside the dialog and is a solid surface; it does not cover the chart's frame loop (no scrim, the canvas count
//   stays 1); two taps choose a range and the label reads "8 Dec to 12 Dec"; the chart asked the store for exactly that window;
//   over 30 days is cut with a sentence that says so; days before the kept history and the future are switched off; Escape closes
//   only the calendar (the dialog stays) and puts focus back on the button; tap targets are 44 px at 390; no sideways scroll.
// Screenshots (light and dark, calendar open, a range chosen, the over-30-days case) go to $ACTIVITY_SHOTS or a temp folder.
// Run: cd ui/apps/chat && npm run build, then  node desktop/test/activity-range-picker.mjs   (needs the Playwright Chromium; helpers/launch.mjs launchChromium)
import { pageFor } from './helpers/page.mjs';
import { launchChromium } from './helpers/launch.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = 8196;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const dist = pageFor(ORIGIN);
const SHOTS = process.env.ACTIVITY_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'activity-range-shots-'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const json = (res, body, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const requests = [];

const server = http.createServer((req, res) => {
	const url = new URL(req.url, 'http://x');

	if (url.pathname === '/api/model/activity') {
		const window = Number(url.searchParams.get('window'));
		const end = Number(url.searchParams.get('end')) || Math.floor(Date.now() / 1000);

		// the Systems page behind the dialog keeps asking for its live minute (no end): only the dialog's range requests count
		if (url.searchParams.has('end')) requests.push({ end, window });
		// a made-up working pattern: bursts of writing every few hours, 120 points across the window
		const points = Array.from({ length: 120 }, (_, i) => {
			const t = end - window + Math.floor((i / 119) * window);
			const burst = Math.max(0, Math.sin(t / 9000)) * 30;

			return { t, wrote: Math.round(burst * 10) / 10, read: Math.round(burst * 4) / 10, context: 0.3 };
		});

		return json(res, { reachable: true, gaps: [], points });
	}
	if (url.pathname === '/health') return json(res, { status: 'ok' });
	if (url.pathname === '/slots') return json(res, []);
	const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);

	if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		return fs.createReadStream(file).pipe(res);
	}
	json(res, { items: [], nextCursor: null, hasMore: false, tasks: [], workspaces: [] });
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const browser = await launchChromium();
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const short = (d) => `${d.getDate()} ${new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(d)}`;

try {
	for (const width of [1440, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 900 } });
		const today = midnight(new Date());
		const day = (d) => page.locator(`[data-testid="activity-range-day"][data-day="${d.getTime()}"]`);
		const goTo = async (d) => {
			for (let i = 0; i < 3 && (await day(d).count()) === 0; i++) {
				const earlier = d < today;

				await page.getByTestId(earlier ? 'activity-range-prev' : 'activity-range-next').click();
			}
		};
		const label = () => page.getByTestId('activity-range-label').textContent();
		const open = async () => {
			if (await page.getByTestId('activity-range-popover').count()) return;
			await page.getByTestId('activity-range-trigger').click();
			await page.getByTestId('activity-range-popover').waitFor();
		};
		const overflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

		page.on('pageerror', (e) => console.log('pageerror', e.message));
		await page.goto(`${ORIGIN}/#/systems`);
		await page.getByTestId('glance-live').waitFor({ timeout: 30000 });
		await page.getByTestId('activity-expand').click();
		await page.getByTestId('model-activity-dialog').waitFor({ timeout: 10000 });
		await page.getByTestId('activity-range-trigger').waitFor();
		await page.waitForTimeout(800);

		check(`1@${width}: starts on Today (live)`, (await label()) === 'Today');
		await open();
		const canvases = await page.evaluate(() => document.querySelectorAll('canvas').length);
		const alpha = await page.getByTestId('activity-range-popover').evaluate((e) => getComputedStyle(e).backgroundColor);

		check(`2@${width}: the calendar is a solid surface (${alpha}) and adds no scrim (${canvases} canvas, no second overlay)`, !/rgba\(.*,\s*0(\.\d+)?\)$/.test(alpha) && canvases === 1 && (await page.locator('[data-slot="dialog-overlay"]').count()) === 1);
		await page.waitForTimeout(400); // the open animation ends
		await page.screenshot({ path: path.join(SHOTS, `${width}-light-open.png`) });

		const oldest = addDays(today, -30);

		await goTo(oldest);
		const before = addDays(oldest, -1);
		const oldestOn = await day(oldest).isEnabled();
		const beforeOff = (await day(before).count()) === 0 || (await day(before).isDisabled());

		await goTo(today);
		const tomorrow = addDays(today, 1);
		const tomorrowOff = (await day(tomorrow).count()) === 0 || (await day(tomorrow).isDisabled());

		check(`3@${width}: the oldest kept day is on (${oldestOn}), the day before it is off (${beforeOff}), the future is off (${tomorrowOff})`, oldestOn && beforeOff && tomorrowOff && (await day(today).isEnabled()));

		if (width === 390) {
			const box = await day(today).evaluate((e) => ({ h: e.offsetHeight, w: e.offsetWidth }));
			const pop = await page.getByTestId('activity-range-popover').boundingBox();

			check(`4@390: day buttons are ${box.w}x${box.h} px (44 or more) and the calendar fits (${Math.round(pop.x)}..${Math.round(pop.x + pop.width)})`, box.w >= 44 && box.h >= 44 && pop.x >= 0 && pop.x + pop.width <= 390);
		}
		check(`5@${width}: no horizontal overflow with the calendar open`, await overflow());

		// a range of 3 days, both months handled
		const first = addDays(today, -6);
		const last = addDays(today, -3);

		await goTo(first);
		await day(first).click();
		check(`6@${width}: after the first tap the hint asks for the last day`, (await page.getByTestId('activity-range-hint').textContent()) === 'Now pick the last day, or tap the same day again to see just that day.');
		await goTo(last);
		await day(last).click();
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		await page.waitForTimeout(700);
		const want = `${short(first)} to ${short(last)}`;

		check(`7@${width}: the label reads "${want}" (got "${await label()}")`, (await label()) === want);
		const asked = requests.at(-1);
		const start = first.getTime() / 1000;
		const end = addDays(last, 1).getTime() / 1000;

		check(`8@${width}: the chart asked for exactly that window (window ${asked.window}, end ${asked.end}; wanted ${end - start}, ${end})`, asked.window === end - start && asked.end === end);
		check(`9@${width}: the dialog shows a still day chart with date marks`, (await page.getByTestId('day-chart').count()) === 1 && (await page.getByTestId('day-chart-axis').textContent()).includes(short(first)));
		await page.screenshot({ path: path.join(SHOTS, `${width}-light-range.png`) });

		// over 30 days: oldest to today
		await open();
		await goTo(oldest);
		await day(oldest).click();
		await goTo(today);
		await day(today).click();
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		await page.waitForTimeout(700);
		const note = await page.getByTestId('activity-range-note').textContent();
		const days = requests.at(-1).window / 86400;

		check(`10@${width}: over 30 days is cut and says so ("${note}")`, /^You chose 31 days\. The longest range is 30 days, so it starts on \d+ \w+\.$/.test(note) && days > 29 && days < 30 && (await label()).endsWith(short(today)));
		await page.screenshot({ path: path.join(SHOTS, `${width}-light-over30.png`) });

		// keyboard: Enter opens, arrows move, Escape closes only the calendar and returns focus
		await page.getByTestId('activity-range-trigger').focus();
		await page.keyboard.press('Enter');
		await page.getByTestId('activity-range-popover').waitFor();
		const focusedDay = () => page.evaluate(() => Number(document.activeElement?.getAttribute('data-day')));

		await page.waitForFunction((t) => Number(document.activeElement?.getAttribute('data-day')) === t, last.getTime()).catch(() => {});
		const startFocus = await focusedDay();

		await page.keyboard.press('ArrowLeft');
		check(`11@${width}: arrow keys move focus by a day (${new Date(startFocus).getDate()} to ${new Date(await focusedDay()).getDate()})`, (await focusedDay()) === addDays(new Date(startFocus), -1).getTime());
		await page.keyboard.press('Escape');
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		check(`12@${width}: Escape closed only the calendar (the dialog stays) and focus is back on the button`, (await page.getByTestId('model-activity-dialog').isVisible()) && (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'activity-range-trigger');

		// quick choice, then dark
		await open();
		await page.getByTestId('activity-range-preset').nth(1).click();
		await page.getByTestId('activity-range-popover').waitFor({ state: 'detached' });
		await page.waitForTimeout(700);
		check(`13@${width}: "7 days" reaches today, asks up to now and clears the note (${requests.at(-1).window / 86400} days)`, requests.at(-1).end <= Date.now() / 1000 && (await page.getByTestId('activity-range-note').count()) === 0);
		await page.evaluate(() => document.documentElement.classList.add('dark'));
		await open();
		await page.waitForTimeout(300);
		await page.screenshot({ path: path.join(SHOTS, `${width}-dark-open.png`) });
		check(`14@${width}: no horizontal overflow in dark`, await overflow());
		await page.keyboard.press('Escape');
		await page.waitForTimeout(300);
		await page.screenshot({ path: path.join(SHOTS, `${width}-dark-range.png`) });
		await page.close();
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await browser.close();
	server.close();
}
console.log(`screenshots: ${SHOTS}`);
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) && results.length > 0 ? 0 : 1);
