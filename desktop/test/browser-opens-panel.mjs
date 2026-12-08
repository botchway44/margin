// A page the MODEL opens in the app browser goes into the side panel (the panel opens its Browser tab), and no separate
// browser window appears. Runs with a temp profile against the live store (read-only use; the side panel keys it changes
// in the settings file are restored by the caller / the runner below).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const before = (await (await fetch(`${STORE}/api/prefs`)).json()).items;
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'))}`] });
const state = () => app.evaluate(({ BrowserWindow }) => {
	const all = BrowserWindow.getAllWindows();
	const main = all.find((w) => w.webContents.getURL().includes(new URL(process.env.LLAMA_UI_URL).host));
	return { visibleOthers: all.filter((w) => w !== main && w.isVisible()).length, docked: main.contentView.children.map((v) => v.webContents.getURL()).filter(Boolean) };
});
try {
	const page = await app.firstWindow();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/'; location.reload(); });
	await page.waitForTimeout(4000);
	check('1: the side panel starts closed', (await page.getByTestId('side-panel').count()) === 0);
	// the model opens a page (the same call its browser_open tool makes for where="app")
	const reply = await page.evaluate(() => window.desktop.browser.run('open', { url: 'https://example.com' }));
	check('2: the page opened', reply.ok === true);
	await page.waitForTimeout(2500);
	check('3: the side panel opened by itself on the Browser tab', (await page.getByTestId('live-browser').count()) === 1);
	const s = await state();
	check('4: the page is in the chat window (side panel)', s.docked.some((u) => /example\.com/.test(u)));
	check('5: and no separate browser window appeared', s.visibleOthers === 0);
	// closing the panel and the model opening another page: it comes back, still no window
	await page.getByRole('button', { name: 'Close the side panel' }).click();
	await page.waitForTimeout(600);
	await page.evaluate(() => window.desktop.browser.run('open', { url: 'https://example.org' }));
	await page.waitForTimeout(2500);
	const s2 = await state();
	check('6: with the panel closed, a second page reopens it and shows there', (await page.getByTestId('live-browser').count()) === 1 && s2.docked.some((u) => /example\.org/.test(u)));
	check('7: still no separate window', s2.visibleOthers === 0);
	const menuShown = await app.evaluate(async ({ BrowserWindow }) => { global.__desktop.agentBrowser.menu.show(); await new Promise((r) => setTimeout(r, 500)); return BrowserWindow.getAllWindows().some((w) => !w.webContents.getURL().includes(new URL(process.env.LLAMA_UI_URL).host) && w.isVisible()); });
	check('8: the menu\'s "Show Agent Browser" still shows the browser window when the person asks for it', menuShown === true);
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	for (const k of new Set([...Object.keys(before), ...Object.keys((await (await fetch(`${STORE}/api/prefs`)).json()).items)])) {
		const now = (await (await fetch(`${STORE}/api/prefs`)).json()).items;
		if (before[k] !== now[k]) await fetch(`${STORE}/api/prefs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: k, value: before[k] ?? null }) });
	}
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
