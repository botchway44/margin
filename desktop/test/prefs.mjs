// Settings live in the store's file, not the browser: a change made in one app profile shows up in a brand-new
// profile (empty browser storage), and settings a browser already had are moved into the file once.
// Run against a throwaway store started with --prefs-file <temp> (never the real one: the move only fills an EMPTY file).
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFS = process.env.PREFS_FILE ?? path.join(DATA, 'prefs.json'); // the stack's store keeps its prefs in its throwaway data folder
const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const file = () => (fs.existsSync(PREFS) ? JSON.parse(fs.readFileSync(PREFS, 'utf8')) : {});
async function open() {
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
	const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(4000);
	return { app, page };
}
const switchState = async (page) => String(await page.getByRole('checkbox').first().getAttribute('aria-checked') ?? await page.getByRole('checkbox').first().isChecked());
try {
	// 1. a setting changed in the UI is written to the file
	let { app, page } = await open();
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	const before = await switchState(page);
	await page.getByRole('checkbox').first().click();
	await page.waitForTimeout(500);
	const save = page.getByRole('button', { name: /^Save/ });
	if (await save.count()) await save.first().click();
	await page.waitForTimeout(1500);
	const after = await switchState(page);
	check('1a: the switch changed in the UI', before !== after);
	check('1b: the settings file now holds the config', typeof file()['Margin.config'] === 'string');
	check('1c: and nothing was left in the browser\'s storage', (await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('Margin.config')).length)) === 0);
	await app.close();

	// 2. a brand-new profile (nothing in its browser storage) shows the same setting: it came from the file
	({ app, page } = await open());
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	check('2: a new profile shows the changed setting', (await switchState(page)) === after);

	// 3. old browser settings move into an empty file once, then leave the browser
	fs.writeFileSync(PREFS, '{}');
	await page.evaluate(() => localStorage.setItem('Margin.movedTest', 'hello'));
	await page.reload();
	await page.waitForTimeout(4000);
	check('3a: the old browser setting is now in the file', file()['Margin.movedTest'] === 'hello');
	check('3b: and gone from the browser', (await page.evaluate(() => localStorage.getItem('Margin.movedTest'))) === null);
	await page.evaluate(() => localStorage.setItem('Margin.config', '{"overwrite":true}'));
	await page.reload();
	await page.waitForTimeout(4000);
	check('3c: a file that has settings is never overwritten by the browser', !String(file()['Margin.config'] ?? '').includes('overwrite'));
	await app.close();
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
