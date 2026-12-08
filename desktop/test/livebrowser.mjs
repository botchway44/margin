// The live browser in the side panel: a real Chromium page placed over the panel (not pictures), following the
// panel's size, and taken off when the panel closes. Run against a throwaway store (--prefs-file <temp>).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
// the chat window's own child views (the docked page shows up here) and whether the browser's window is on screen
const views = () => app.evaluate(({ BrowserWindow }) => {
	const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(new URL(process.env.LLAMA_UI_URL).host));
	const other = BrowserWindow.getAllWindows().find((w) => w !== main);
	return { docked: main.contentView.children.map((v) => ({ url: v.webContents.getURL(), bounds: v.getBounds() })), browserWindowVisible: Boolean(other && other.isVisible()) };
});
try {
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(4000);
	if (await page.getByTestId('side-panel-toggle').count()) await page.getByTestId('side-panel-toggle').click();
	const panel = page.getByTestId('side-panel');
	await panel.getByRole('tab', { name: 'Browser' }).click();
	await page.waitForTimeout(1000);
	check('1: the Browser tab is the live browser', (await panel.getByTestId('live-browser').count()) === 1);
	await panel.getByTestId('live-address').fill('example.com');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(5000);
	let v = await views();
	const doc = v.docked.find((d) => /example\.com/.test(d.url));
	const area = await panel.getByTestId('live-area').boundingBox();
	console.log('        docked:', JSON.stringify(doc), 'area:', JSON.stringify(area));
	check('2: the real page is in the chat window (a live Chromium view, not a picture)', Boolean(doc));
	check('3: placed exactly over the panel\'s browser area', Boolean(doc) && Math.abs(doc.bounds.x - area.x) <= 2 && Math.abs(doc.bounds.width - area.width) <= 2 && Math.abs(doc.bounds.y - area.y) <= 2);
	check('4: and the separate browser window stays hidden', !v.browserWindowVisible);
	const shot = process.env.SHOT;
	if (shot) fs.writeFileSync(shot, await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(new URL(process.env.LLAMA_UI_URL).host)).capturePage()).toPNG().toString('base64')), 'base64');
	// the page beside the panel scrolls (or anything moves): the live page follows, never covering the panel's header
	await page.evaluate(() => { document.querySelector('[data-testid=live-browser]').style.paddingTop = '120px'; });
	await page.waitForTimeout(600);
	const areaNow = await panel.getByTestId('live-area').boundingBox();
	const after = (await views()).docked.find((d) => /example\.com/.test(d.url));
	const headerBottom = (await panel.getByTestId('live-address').boundingBox()).y;
	console.log('        after the move: area', JSON.stringify(areaNow), 'docked', JSON.stringify(after?.bounds));
	check('3b: when the panel\'s area moves (pushed down 120px), the live page moves with it, below the controls', Boolean(after) && Math.abs(after.bounds.y - Math.max(0, areaNow.y)) <= 2 && after.bounds.y > headerBottom);
	await page.evaluate(() => { document.querySelector('[data-testid=live-browser]').style.paddingTop = ''; });
	await page.waitForTimeout(400);
	// an error box (any dialog) opens in the chat page: the live page steps aside so it can be read, then comes back
	await page.evaluate(() => { const d = document.createElement('div'); d.setAttribute('role', 'alertdialog'); d.id = 'fake-error'; document.body.appendChild(d); });
	await page.waitForTimeout(500);
	check('3c: with a dialog open the live page is off the window', !(await views()).docked.some((d) => /example\.com/.test(d.url)));
	await page.evaluate(() => document.getElementById('fake-error').remove());
	await page.waitForTimeout(500);
	check('3d: and back in place when the dialog closes', (await views()).docked.some((d) => /example\.com/.test(d.url)));
	const handle = await page.getByTestId('side-panel-handle').boundingBox();
	await page.mouse.move(handle.x + handle.width / 2, handle.y + 300);
	await page.mouse.down();
	await page.mouse.move(handle.x - 150, handle.y + 300, { steps: 6 });
	await page.mouse.up();
	await page.waitForTimeout(800);
	v = await views();
	const moved = v.docked.find((d) => /example\.com/.test(d.url));
	check(`5: it follows when the panel is dragged wider (${doc?.bounds.width} -> ${moved?.bounds.width})`, Boolean(moved) && moved.bounds.width - doc.bounds.width > 100);
	// the agent can use the same page: a snapshot of the tab the person opened
	const snap = await page.evaluate(() => window.desktop.browser.run('tabs').then(async (r) => window.desktop.browser.run('snapshot', { tab: r.active })));
	check('6: the agent reads the very page the person opened', /Example Domain/.test(JSON.stringify(snap)));
	await panel.getByRole('button', { name: 'Close the side panel' }).click();
	await page.waitForTimeout(800);
	v = await views();
	check('7: closing the panel takes the page off the chat window', !v.docked.some((d) => /example\.com/.test(d.url)));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
