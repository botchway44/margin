// The side panel: files open there (not inside the page), it is resized by dragging its edge, the width and
// open state are kept, and the Browser and Tasks tabs work. Run against a throwaway store (--prefs-file <temp>).
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForURL(/127\.0\.0\.1:8123/, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/home'; location.reload(); });
	await page.waitForTimeout(5000);
	const panel = page.getByTestId('side-panel');
	check('1: the panel starts closed', (await panel.count()) === 0);
	await page.getByTestId('home-artifacts').getByTestId('artifact-card').first().click();
	await page.waitForTimeout(1500);
	check('2a: picking a file opens it in the side panel', (await panel.count()) === 1 && (await panel.getByTestId('artifact-viewer').count()) === 1);
	check('2b: and not inside the page', (await page.getByTestId('home-artifacts').getByTestId('artifact-viewer').count()) === 0);
	const before = (await panel.boundingBox()).width;
	const handle = await page.getByTestId('side-panel-handle').boundingBox();
	await page.mouse.move(handle.x + handle.width / 2, handle.y + 300);
	await page.mouse.down();
	await page.mouse.move(handle.x - 200, handle.y + 300, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(500);
	const after = (await panel.boundingBox()).width;
	check(`3a: dragging the edge 200px left widens it (${Math.round(before)} -> ${Math.round(after)})`, after - before > 150);
	const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	check(`3b: the page beside it still fits (overflow ${over}px)`, over <= 0);
	await page.reload();
	await page.waitForTimeout(5000);
	check('4: after a reload the panel is still open at the new width', (await panel.count()) === 1 && Math.abs((await panel.boundingBox()).width - after) < 4);
	await panel.getByRole('tab', { name: 'Browser' }).click();
	await page.waitForTimeout(3000);
	check('5: the Browser tab lists what the agent\'s browsers have open (or says none)', (await panel.getByTestId('browser-peek').count()) === 1);
	// the person drives: type an address, open it in the hidden browser, click on its picture, bookmark it
	await panel.getByTestId('browser-address').fill('example.com');
	await panel.getByTestId('browser-target').selectOption('background');
	await panel.getByRole('button', { name: 'Go', exact: true }).click();
	const shot = panel.getByTestId('browser-shot');
	await shot.waitFor({ timeout: 60000 }).catch(() => {});
	check('5b: an address the person typed opens in the hidden browser and its picture shows', (await shot.count()) === 1);
	const box = await shot.boundingBox();
	const link = await page.evaluate(async () => {
		const r = await fetch('http://127.0.0.1:8124/api/browser/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'tabs' }) });
		return (await r.json()).tabs;
	});
	const tab = link.find((t) => /example\.com/.test(t.url));
	// where the page's only link is (from the page itself), turned into a point on the picture
	const rect = await page.evaluate(async (id) => {
		const r = await fetch('http://127.0.0.1:8124/api/browser/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'eval', tab: id, js: 'JSON.stringify(document.querySelector("a").getBoundingClientRect())' }) });
		return JSON.parse((await r.json()).result);
	}, tab.tab);
	const scale = box.width / 1280;
	await page.mouse.click(box.x + (rect.x + rect.width / 2) * scale, box.y + (rect.y + rect.height / 2) * scale);
	await page.waitForTimeout(4000);
	const tabsNow = (await page.evaluate(async () => (await (await fetch('http://127.0.0.1:8124/api/browser/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'tabs' }) })).json()).tabs));
	const moved = tabsNow.find((t) => t.tab === tab.tab);
	console.log('        after the click:', moved && moved.url);
	check('5c: clicking the link on the picture follows it in the hidden browser', Boolean(moved) && !/^https?:\/\/example\.com\/?$/.test(moved.url));
	await panel.getByTestId('bookmark-toggle').click();
	await page.waitForTimeout(800);
	check('5d: the page can be bookmarked (kept in the settings file)', (await panel.getByTestId('bookmark').count()) === 1 && /bookmarks/.test(JSON.stringify(await (await fetch('http://127.0.0.1:8124/api/prefs')).json())));
	await panel.getByRole('tab', { name: 'Tasks' }).click();
	await page.waitForTimeout(800);
	await panel.getByRole('tab', { name: 'Logs' }).click();
	await page.waitForTimeout(2500);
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
