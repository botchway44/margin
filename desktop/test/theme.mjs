// The colour mode (System / Light / Dark) stays where the person put it. REAL Electron app, throwaway stack and profile.
// One source of truth: the saved setting (`theme` in the settings file). After choosing a mode in Settings and leaving or
// reloading, the page, the browser copy (mode-watcher-mode) and the saved setting must all say the same thing.
// At 1440 and 390: the Theme control picks, and the page has no horizontal overflow.
import { electron } from './helpers/launch.mjs';
import { DATA, UI_RE } from './helpers/stack.mjs';
import { setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFS = path.join(DATA, 'prefs.json');
const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const saved = () => {
	try {
		return JSON.parse(JSON.parse(fs.readFileSync(PREFS, 'utf8'))['Margin.config'] ?? '{}').theme ?? null;
	} catch {
		return null;
	}
};
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const open = async () => {
	const app = await launch();
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3500);

	return { app, page };
};
const state = (page) => page.evaluate(() => ({
	dark: document.documentElement.classList.contains('dark'),
	watcher: localStorage.getItem('mode-watcher-mode')
}));
// the pretend operating system appearance: the page's own prefers-color-scheme (the owner's real setting is never touched; nativeTheme does not reach a window that is off screen)
const OS = (app, dark, page) => page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
async function settings(page) {
	await page.evaluate(() => { location.hash = '#/settings'; });
	await page.waitForTimeout(1500);
	await page.reload();
	await page.waitForTimeout(3000);
}
async function pick(page, label) {
	await page.locator('button.matte-key').filter({ hasText: /^\s*(System|Light|Dark)\s*$/ }).first().click();
	await page.getByRole('option', { name: label }).click();
	await page.waitForTimeout(500);
}
async function save(page) {
	const button = page.getByRole('button', { name: /^Save/ });

	if (await button.count()) await button.first().click();
	await page.waitForTimeout(1200);
}
try {
	for (const [width, height] of [[1440, 900], [390, 844]]) {
		let { app, page } = await open();

		await setViewport(app, page, width, height);
		await settings(page);
		check(`${width}: no overflow on Settings`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

		// choose Dark and leave without pressing Save: it still must stay Dark after a reload
		await OS(app, false, page);
		await pick(page, 'Dark');
		console.log('  after pick Dark', JSON.stringify(await state(page)), 'saved:', saved());
		await page.reload();
		await page.waitForTimeout(3000);
		let s = await state(page);

		console.log('  after reload', JSON.stringify(s), 'saved:', saved());
		check(`${width}: Dark (picked, reloaded) is Dark`, s.dark && s.watcher === 'dark');
		check(`${width}: Dark is saved`, saved() === 'dark');

		// relaunch the app: still Dark
		await app.close();
		({ app, page } = await open());
		await OS(app, false, page);
		await page.waitForTimeout(500);
		s = await state(page);
		console.log('  after relaunch', JSON.stringify(s), 'saved:', saved());
		check(`${width}: Dark (relaunched) is Dark`, s.dark && s.watcher === 'dark');

		// System follows the operating system and keeps following it
		await settings(page);
		await pick(page, 'System');
		await save(page);
		await OS(app, true, page);
		await page.waitForTimeout(800);
		check(`${width}: System with OS dark is dark`, (await state(page)).dark);
		await OS(app, false, page);
		await page.waitForTimeout(800);
		check(`${width}: System follows the OS to light`, !(await state(page)).dark);
		await page.reload();
		await page.waitForTimeout(3000);
		s = await state(page);
		check(`${width}: System (reloaded) is System`, s.watcher === 'system' && saved() === 'system');

		// Light stays Light even when the OS is dark
		await pick(page, 'Light');
		await OS(app, true, page);
		await page.reload();
		await page.waitForTimeout(3000);
		s = await state(page);
		console.log('  light + OS dark', JSON.stringify(s), 'saved:', saved());
		check(`${width}: Light with the OS dark stays light`, !s.dark && s.watcher === 'light' && saved() === 'light');
		await app.close();
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
}
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
