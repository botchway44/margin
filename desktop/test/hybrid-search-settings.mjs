// Settings, Search: "Search by meaning too" (C-445 S5). REAL Electron app, throwaway stack and profile, at 1440, 1024, 768 and 390 wide.
//   - the switch starts OFF and the line says "Off"; there is nothing to remove; the section is tagged Experimental;
//   - turning it on is saved at once as the store's pref Margin.hybridSearch = "1" (and "0" again when turned off);
//   - turning it on does NOT fetch anything: the line says "Model not downloaded: words only" and a button "Download the model (37 MB)" asks the store
//     (POST /api/downloads/start-embedding {id: "embedding"}, answered here by a fake, so no 37 MB download starts) once, when clicked;
//   - "Remove saved search data": the store's status is patched to hold vectors, the button asks first, the POST /api/search/hybrid/remove carries the page token,
//     and when the (faked) store has none left the block goes away;
//   - the Saved pill covers neither the switch's label nor the Experimental tag; tap targets are at least 44 px on touch widths; no horizontal overflow.
import { electron } from './helpers/launch.mjs';
import { DATA, UI_RE } from './helpers/stack.mjs';
import { setViewport } from './helpers/window.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PREFS = path.join(DATA, 'prefs.json');
const SHOTS = process.env.SHOTS_DIR;
const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const pref = () => {
	try {
		return JSON.parse(fs.readFileSync(PREFS, 'utf8'))['Margin.hybridSearch'] ?? null;
	} catch {
		return null;
	}
};
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const LINE = '[data-testid=hybrid-status]';
const TOUCH = 768; // the rail and tab bar switch here: at or below it, controls must be tappable
const clear = (page, a, b) => page.evaluate(([x, y]) => {
	const first = document.querySelector(x)?.getBoundingClientRect();
	const second = (y.startsWith('label:') ? [...document.querySelectorAll('label')].find((l) => l.textContent.includes(y.slice(6))) : document.querySelector(y))?.getBoundingClientRect();

	return !!first && !!second && (first.right <= second.left || first.left >= second.right || first.bottom <= second.top || first.top >= second.bottom);
}, [a, b]);
const tall = (page, selector) => page.evaluate((x) => { const r = document.querySelector(x)?.getBoundingClientRect(); return !!r && r.height >= 44; }, selector);
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

try {
	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
		const page = await app.firstWindow();
		const starts = [];
		const removes = [];
		let vectors = 5;

		await page.route('**/api/downloads/start-embedding', async (route) => {
			starts.push(route.request().postData());
			await route.fulfill({ body: '{}', contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, status: 200 });
		});
		await page.route('**/api/search/hybrid/status', async (route) => {
			const real = await route.fetch();
			const body = await real.json();

			await route.fulfill({ response: real, json: { ...body, embedded_messages: vectors, embedded_pages: 0 } }); // the throwaway store has no model: pretend vectors exist
		});
		await page.route('**/api/search/hybrid/remove', async (route) => {
			removes.push(route.request().headers()['x-margin-ui'] ?? '');
			vectors = 0;
			await route.fulfill({ body: '{"removed":true}', contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, status: 200 });
		});
		await page.waitForURL(UI_RE, { timeout: 60000 });
		await page.waitForTimeout(3500);
		await setViewport(app, page, width, height);
		await page.evaluate(() => { location.hash = '#/settings'; });
		await page.waitForTimeout(1500);
		await page.getByText('Search', { exact: true }).locator('visible=true').last().click();
		const toggle = page.getByRole('checkbox', { name: /Search by meaning too/ });

		await toggle.waitFor({ timeout: 15000 });
		await page.locator(LINE).waitFor({ timeout: 15000 });
		check(`${width}: the switch starts off`, !(await toggle.isChecked()));
		await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'Off', LINE, { timeout: 10000 });
		check(`${width}: the line says Off`, true);
		check(`${width}: the section is tagged Experimental`, (await page.locator('[data-testid=hybrid-experimental]').count()) === 1);
		check(`${width}: no overflow`, await overflow(page));

		await toggle.click();
		await page.waitForSelector('[data-testid=settings-save-status][data-state=saved]', { timeout: 5000 });
		check(`${width}: the Saved pill does not cover the switch's label`, await clear(page, '[data-testid=settings-save-status]', 'label:Search by meaning too'));
		check(`${width}: the Saved pill does not cover the Experimental tag`, await clear(page, '[data-testid=settings-save-status]', '[data-testid=hybrid-experimental]'));
		check(`${width}: turning it on is saved as the store pref "1"`, pref() === '1');
		await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'Model not downloaded: words only', LINE, { timeout: 15000 });
		check(`${width}: the line says the model is not downloaded`, true);
		check(`${width}: turning it on did not fetch anything by itself`, starts.length === 0);
		const get = page.locator('[data-testid=hybrid-download]');

		await get.waitFor({ timeout: 10000 });
		check(`${width}: the button says what it downloads and how big`, (await get.textContent()).includes('Download the model (37 MB)'));
		if (width <= TOUCH) check(`${width}: the download button is at least 44 px tall`, await tall(page, '[data-testid=hybrid-download]'));
		check(`${width}: no overflow with the line and the button`, await overflow(page));
		if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `hybrid-on-${width}.png`) });
		await get.click();
		for (let t = 0; t < 40 && starts.length === 0; t++) await page.waitForTimeout(100);
		check(`${width}: the click asked the store for the model, once`, starts.length === 1 && JSON.parse(starts[0]).id === 'embedding');

		await toggle.click();
		await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'Off', LINE, { timeout: 15000 });
		check(`${width}: turning it off is saved as "0" and the line says Off`, pref() === '0');
		check(`${width}: turning it off did not fetch the model again`, starts.length === 1);

		const remove = page.locator('[data-testid=hybrid-remove-button]');

		await remove.waitFor({ timeout: 10000 });
		check(`${width}: with vectors saved and the switch off the red Remove button is there`, (await remove.textContent()).includes('Remove saved search data') && (await remove.getAttribute('class')).includes('text-destructive'));
		if (width <= TOUCH) check(`${width}: the remove button is at least 44 px tall`, await tall(page, '[data-testid=hybrid-remove-button]'));
		check(`${width}: no overflow with the remove block`, await overflow(page));
		await remove.click();
		const dialog = page.locator('[role=alertdialog], [role=dialog]').first();

		await dialog.waitFor({ timeout: 5000 });
		check(`${width}: it asks first, in plain words`, (await dialog.textContent()).includes('Remove saved search data?') && removes.length === 0);
		await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
		for (let t = 0; t < 40 && removes.length === 0; t++) await page.waitForTimeout(100);
		check(`${width}: confirming sends the remove, once, with the page token`, removes.length === 1 && removes[0].length > 0);
		await page.locator('[data-testid=hybrid-remove]').waitFor({ state: 'detached', timeout: 10000 });
		check(`${width}: once nothing is left the remove block goes away`, true);
		vectors = 5;
		await app.close();
	}
} finally {
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
