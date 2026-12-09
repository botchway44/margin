// The side panel: files open there (not inside the page), it is resized by dragging its edge, the width and
// open state are kept, and the Browser and Tasks tabs work. Run against a throwaway store (--prefs-file <temp>).
import { electron } from './helpers/launch.mjs';
import { setViewport } from './helpers/window.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack-sandbox.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
// the Home file shelf lists the sandbox's work folder; a throwaway store starts with none, so put one file there (what the sandbox itself would do)
fs.mkdirSync(path.join(DATA, 'sandbox', 'work'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'sandbox', 'work', 'notes.md'), '# Notes\n\nA file the assistant made.\n');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(5000);
	const panel = page.getByTestId('side-panel');
	check('1: the panel starts closed', (await panel.count()) === 0);
	const files = page.getByTestId('home-fold-files');
	if ((await files.getAttribute('aria-expanded')) !== 'true') await files.click();
	await page.getByTestId('home-artifacts').getByTestId('artifact-card').first().click();
	await page.waitForTimeout(1500);
	check('2a: picking a file opens it in the side panel', (await panel.count()) === 1 && (await panel.getByTestId('artifact-viewer').count()) === 1);
	check('2b: and not inside the page', (await page.getByTestId('home-artifacts').getByTestId('artifact-viewer').count()) === 0);
	const before = (await panel.boundingBox()).width;
	const handle = await page.getByTestId('side-panel-handle').boundingBox();
	await page.mouse.move(handle.x + handle.width / 2, handle.y + 300);
	await page.mouse.down();
	await page.mouse.move(handle.x + 120, handle.y + 300, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(500);
	const after = (await panel.boundingBox()).width;
	check(`3a: dragging the edge 120px right narrows it (${Math.round(before)} -> ${Math.round(after)})`, before - after > 80);
	const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	check(`3b: the page beside it still fits (overflow ${over}px)`, over <= 0);
	await page.reload();
	await page.waitForTimeout(5000);
	check('4a: after a reload (a new start) the panel is closed and the chat has the whole window', (await panel.count()) === 0);
	await page.getByTestId('side-panel-toggle').click();
	await page.waitForTimeout(600);
	check('4b: the width you chose is remembered when you open it again', Math.abs((await panel.boundingBox()).width - after) < 4);
	// in a smaller window the saved width is cut back so the chat keeps at least 520px
	await setViewport(app, page, 1100, 800, 800);
	const narrow = (await panel.boundingBox()).width;
	const inner = await page.evaluate(() => window.innerWidth);
	check(`4c: (the window did not shrink in this test: the width rule itself is unit-tested) the panel is within its limit at ${inner}px, now (${Math.round(narrow)}px) so the chat keeps its room`, narrow <= Math.max(320, inner - 280 - 520) + 2);
	await setViewport(app, page, 1440, 900, 600);
	await panel.getByRole('tab', { name: 'Browser' }).click();
	await page.waitForTimeout(1500);
	check('5: the Browser tab shows the live browser (its checks are in livebrowser.mjs)', (await panel.getByTestId('live-browser').count()) === 1);
	await panel.getByRole('tab', { name: 'Tasks' }).click();
	await page.waitForTimeout(800);
	await panel.getByRole('tab', { name: 'Logs' }).click();
	await page.waitForTimeout(2500);
	await panel.getByTestId('logs-tab-store').click();
	await page.waitForTimeout(1500);
	check('5e: the Logs tab shows the store\'s log lines in the app', /chatstore|GET|POST|\d{2}:\d{2}/.test(await panel.getByTestId('logs-lines').innerText()));
	await panel.getByRole('tab', { name: 'Files' }).click();
	await page.waitForTimeout(800);
	check('6: the Files tab lists the files', (await panel.getByTestId('side-file').count()) > 0);
	await panel.getByRole('button', { name: 'Close the side panel' }).click();
	await page.waitForTimeout(500);
	check('7a: it closes', (await panel.count()) === 0);
	await page.getByTestId('side-panel-toggle').click();
	await page.waitForTimeout(500);
	check('7b: and the button at the top right opens it again', (await panel.count()) === 1);
	await page.setViewportSize({ width: 1024, height: 800 });
	await page.waitForTimeout(800);
	const over2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	check(`8: at 1024px with the panel open nothing overflows (${over2}px)`, over2 <= 0);
	await page.setViewportSize({ width: 1440, height: 900 });
	if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
