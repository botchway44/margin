// Settings, Search: "Search by meaning too" (C-445 S5). REAL Electron app, throwaway stack and profile, at 1440 and 390 wide.
//   - the switch starts OFF and the line says "Off"; there is nothing to remove;
//   - turning it on is saved at once as the store's pref Margin.hybridSearch = "1" (and "0" again when turned off);
//   - with no model downloaded it asks the store to fetch it (POST /api/downloads/start-embedding {id: "embedding"}: answered
//     here by a fake, so no 37 MB download starts) and the line, read from the store's own status route, says "Model not downloaded: words only";
//   - no horizontal overflow.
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
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

try {
	for (const [width, height] of [[1440, 900], [390, 844]]) {
		const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
		const page = await app.firstWindow();
		const starts = [];

		await page.route('**/api/downloads/start-embedding', async (route) => {
			starts.push(route.request().postData());
			await route.fulfill({ body: '{}', contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, status: 200 });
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
		check(`${width}: nothing to remove yet`, (await page.locator('[data-testid=hybrid-remove]').count()) === 0);
		check(`${width}: no overflow`, await overflow(page));
		check(`${width}: the section is tagged Experimental`, (await page.locator('[data-testid=hybrid-experimental]').count()) === 1);

		await toggle.click();
		await page.waitForSelector('[data-testid=settings-save-status][data-state=saved]', { timeout: 5000 });
		const clear = await page.evaluate(() => {
			const pill = document.querySelector('[data-testid=settings-save-status]').getBoundingClientRect();
			const label = [...document.querySelectorAll('label')].find((l) => /Search by meaning too/.test(l.textContent)).getBoundingClientRect();

			return label.right <= pill.left || label.left >= pill.right || label.bottom <= pill.top || label.top >= pill.bottom;
		});

		check(`${width}: the Saved pill does not cover the switch's label`, clear);
		check(`${width}: turning it on is saved as the store pref "1"`, pref() === '1');
		await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'Model not downloaded: words only', LINE, { timeout: 15000 });
		check(`${width}: the line says the model is not downloaded`, true);
		check(`${width}: it asked the store for the model, once`, starts.length === 1 && JSON.parse(starts[0]).id === 'embedding');
		check(`${width}: no overflow with the line`, await overflow(page));
		if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `hybrid-on-${width}.png`) });

		await toggle.click();
		await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === 'Off', LINE, { timeout: 15000 });
		check(`${width}: turning it off is saved as "0" and the line says Off`, pref() === '0');
		check(`${width}: turning it off did not fetch the model again`, starts.length === 1);
		await app.close();
	}
} finally {
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
