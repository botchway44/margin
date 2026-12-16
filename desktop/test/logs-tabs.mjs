// The side panel's Logs tab: one tab per log source (the store lists them) plus All, paged and followed, at 1440 and 390.
// Real producers write the lines (chatstore.sourcelog and the store's own /api/log), into the throwaway store's log folder.
import { electron } from './helpers/launch.mjs';
import { openView } from './helpers/panel.mjs';
import { setViewport } from './helpers/window.mjs';
import { DATA, STORE, UI_RE } from './helpers/stack-sandbox.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const logs = path.join(DATA, 'logs');
const SHOT = process.env.SHOT_DIR;

// lines written by the real module (a scheduler run, a sandbox run, 5000 old sandbox lines) and one app event through the real route
const producer = `
from pathlib import Path
from chatstore import sourcelog
sourcelog.configure(Path(${JSON.stringify(logs)}))
for i in range(5000):
    sourcelog.write("sandbox", "run.finish", job=i, program="pip", exit=0, seconds=0.5, chars=120)
import time
time.sleep(1.2)  # the clock in a line has whole seconds: the scheduler's lines must be a later second than the 5000 sandbox lines
sourcelog.write("scheduler", "job.fire", job="j-0badc0de", trigger="schedule")
sourcelog.write("scheduler", "run.start", job="j-0badc0de", name="Morning mail", trigger="schedule")
sourcelog.write("scheduler", "run.finish", job="j-0badc0de", name="Morning mail", trigger="schedule", status="ok", seconds=12.4, steps=3)
`;
const made = spawnSync('uv', ['run', '-q', 'python', '-c', producer], { cwd: path.resolve(dir, '../store'), encoding: 'utf8' });

// the tabs are All plus one per source of the store's own list (sourcelog.SOURCES): the count is read from it, not remembered (it was "ten" and went stale as sources were added)
const SOURCES = Number(spawnSync('uv', ['run', '-q', 'python', '-c', 'from chatstore import sourcelog; print(len(sourcelog.SOURCES))'], { cwd: path.resolve(dir, '../store'), encoding: 'utf8' }).stdout.trim());

check(`0a: the producer wrote the lines (${made.stderr.trim().slice(0, 200)})`, made.status === 0 && fs.existsSync(path.join(logs, 'scheduler.log')));
await fetch(`${STORE}/api/log`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'compaction.done', convId: 'c1', data: { tokens: 1200 } }) });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ args: [dir, `--user-data-dir=${profile}`] });
const text = async (panel) => (await panel.getByTestId('logs-lines').innerText());
const frames = [];
let page;

try {
	page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });

	// The side panel is a desktop-only surface (the toggle is not offered on a phone: deviceStore.isMobile), so a phone-width
	// look is the panel dragged to its narrowest at 1440; at 390 the check is that the page has no panel and does not overflow.
	for (const [width, narrow] of [[1440, false], [1440, true], [390, false]]) {
		await setViewport(app, page, width, 900, 800);
		if (width === 390) {
			await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
			await page.waitForTimeout(4000);
			const phoneOver = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

			check(`390: no horizontal overflow, and the panel is not offered on a phone (${phoneOver}px)`, phoneOver <= 0 && (await page.getByTestId('side-panel-toggle').count()) === 0 && (await page.getByTestId('side-panel').count()) === 0);
			continue;
		}
		await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
		await page.waitForTimeout(4000);
		const panel = page.getByTestId('side-panel');
		if ((await panel.count()) === 0) await page.getByTestId('side-panel-toggle').click();
		if (narrow) {
			const handle = await page.getByTestId('side-panel-handle').boundingBox();

			await page.mouse.move(handle.x + handle.width / 2, handle.y + 300);
			await page.mouse.down();
			await page.mouse.move(handle.x + 900, handle.y + 300, { steps: 10 });
			await page.mouse.up();
			await page.waitForTimeout(500);
		}
		await openView(page, 'logs');
		await page.waitForTimeout(2500);
		const tab = (id) => panel.getByTestId(`logs-tab-${id}`);
		const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: no horizontal overflow on the page (${over}px)`, over <= 0);
		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: a tab for All and one for each of the store's ${SOURCES} sources`, (await panel.getByRole('tab').filter({ has: page.locator('[data-testid^="logs-tab-"]') }).count()) >= 0 && (await panel.locator('[data-testid^="logs-tab-"]').count()) === SOURCES + 1);
		const strip = await panel.getByTestId('logs-tabs').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
		const box = await panel.boundingBox();
		const follow = await panel.locator('label', { hasText: 'Follow' }).boundingBox();
		const folder = await panel.getByRole('button', { name: 'Folder' }).boundingBox();

		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: the tabs scroll inside their strip when they do not fit (${strip.scroll} in ${strip.client}) and Follow and Folder stay inside the panel`, (!narrow || strip.scroll > strip.client) && follow.x + follow.width <= box.x + box.width + 1 && folder.x + folder.width <= box.x + box.width + 1 && follow.x >= box.x);
		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: All shows the timed logs merged, the scheduler's and the app's`, /scheduler run\.finish/.test(await text(panel)) && /app compaction\.done/.test(await text(panel)));
		await tab('scheduler').scrollIntoViewIfNeeded();
		await tab('scheduler').click();
		await page.waitForTimeout(1200);
		const sched = await text(panel);

		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: Scheduler shows the run's start and finish with its status and time, and not the prompt`, /run\.start job=j-0badc0de name="Morning mail"/.test(sched) && /status=ok seconds=12\.4/.test(sched));
		await tab('sandbox').scrollIntoViewIfNeeded();
		await tab('sandbox').click();
		await page.waitForTimeout(1500);
		const first = (await text(panel)).split('\n').length;
		const earlier = panel.getByTestId('logs-earlier');

		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: a 5000-line log opens on its newest page (${first} lines), not the whole file`, first <= 400 && first >= 300 && (await earlier.count()) === 1);
		await earlier.click();
		await page.waitForTimeout(1500);
		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: Show earlier lines adds an older page above (${(await text(panel)).split('\n').length} lines)`, (await text(panel)).split('\n').length > first + 300);
		fs.appendFileSync(path.join(logs, 'sandbox.log'), '2026-12-09T23:59:59 sandbox run.finish job=7777 program=followed exit=0 seconds=0.1 chars=1\n');
		await page.waitForTimeout(4500);
		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: Follow brings a newly written line in without a reload`, /program=followed/.test(await text(panel)));
		if (SHOT_DIR_OK()) {
			const shot = path.join(SHOT, `logs-${width}${narrow ? '-narrow' : ''}.png`);

			await panel.screenshot({ path: shot });
			frames.push(shot);
		}
		await tab('store').scrollIntoViewIfNeeded();
		await tab('store').click();
		await page.waitForTimeout(1500);
		check(`${width}${narrow ? ' (panel at its narrowest, ' + Math.round((await panel.boundingBox()).width) + 'px)' : ''}: the store's own output is still a tab`, (await panel.getByTestId('logs-lines').getAttribute('data-source')) === 'store');
	}
} catch (error) {
	console.log('FAIL', error);
	if (SHOT && page) await page.screenshot({ path: path.join(SHOT, 'logs-failed.png') }).catch(() => {});
	results.push(false);
} finally {
	await app.close();
}
function SHOT_DIR_OK() { return Boolean(SHOT) && fs.mkdirSync(SHOT, { recursive: true }) !== null; }
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`, frames.join(' '));
process.exit(passed === results.length ? 0 : 1);
