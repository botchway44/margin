// Settings save themselves (AGENTS.md, "Settings save themselves"). REAL Electron app, throwaway stack and profile.
// At 1440, 1024, 768 and 390 (state is asserted, not words):
//   - an autosaved setting (a checkbox, a number left with Tab): the shared status says "saved" (data-state), it goes away by
//     itself, no unsaved bar appears, and the value is in the settings file and still there after a reload;
//   - an explicit-Save setting (the system message): typing shows the sticky unsaved bar and the "Edited" mark, the file is
//     NOT touched, Discard puts the saved value back and hides the bar, leaving Settings and coming back keeps the edit, Save
//     writes it to the file and the bar goes away, and it is still there after a reload;
//   - the bar sits inside the window, nothing covers its buttons, and on touch widths its buttons are at least 44px tall;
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
const config = () => {
	try {
		return JSON.parse(JSON.parse(fs.readFileSync(PREFS, 'utf8'))['Margin.config'] ?? '{}');
	} catch {
		return {};
	}
};
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const launch = () => electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const STATUS = '[data-testid=settings-save-status]';
const BAR = '[data-testid=settings-unsaved-bar]';

async function open() {
	const app = await launch();
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3500);

	return { app, page };
}
async function settings(page) {
	await page.evaluate(() => { location.hash = '#/settings'; });
	await page.waitForSelector('#liveMarkdownPreview', { timeout: 15000 });
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function shot(page, selector, name) {
	await page.waitForTimeout(400);
	if (SHOTS) await page.locator(selector).first().screenshot({ path: path.join(SHOTS, `${name}.png`) });
}
try {
	for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844]]) {
		const touch = width < 1024;
		let { app, page } = await open();

		await setViewport(app, page, width, height);
		await settings(page);
		check(`${width}: no overflow on Settings`, await overflow(page));
		check(`${width}: no unsaved bar before any edit`, (await page.locator(BAR).count()) === 0);

		// 1. an autosaved checkbox: saved at once, shown, gone by itself, in the file
		const before = Boolean(config().liveMarkdownPreview);

		await page.locator('#liveMarkdownPreview').click();
		await page.waitForSelector(`${STATUS}[data-state=saved]`, { timeout: 5000 });
		check(`${width}: checkbox shows the saved state`, true);
		await shot(page, STATUS, `saved-${width}`);
		check(`${width}: checkbox is in the settings file`, Boolean(config().liveMarkdownPreview) === !before);
		check(`${width}: a checkbox change shows no unsaved bar`, (await page.locator(BAR).count()) === 0);
		await page.waitForSelector(STATUS, { state: 'detached', timeout: 8000 });
		check(`${width}: the saved state goes away by itself`, true);

		// 2. an autosaved number: kept when the field is left
		await page.locator('#pasteLongTextToFileLen').fill(String(4000 + width));
		check(`${width}: a number is not saved while it is being typed`, config().pasteLongTextToFileLen !== 4000 + width);
		await page.locator('#pasteLongTextToFileLen').press('Tab');
		await page.waitForSelector(`${STATUS}[data-state=saved]`, { timeout: 5000 });
		check(`${width}: a number is saved when the field is left`, Number(config().pasteLongTextToFileLen) === 4000 + width);

		// 3. an explicit-Save setting: the sticky bar, the Edited mark, Discard
		const system = page.locator('#systemMessage');

		await system.scrollIntoViewIfNeeded();
		await system.fill('Answer in French');
		await page.waitForSelector(BAR, { timeout: 5000 });
		check(`${width}: typing the system message shows the unsaved bar`, true);
		check(`${width}: the changed field is marked Edited`, (await page.locator('[data-testid=setting-edited]').count()) === 1);
		check(`${width}: the system message is NOT saved while typing`, !config().systemMessage);
		await shot(page, BAR, `bar-${width}`);

		const box = await page.locator(BAR).boundingBox();
		const inside = await page.evaluate(() => innerHeight);

		check(`${width}: the bar is inside the window`, box !== null && box.y >= 0 && box.y + box.height <= inside + 1);

		const save = page.locator('[data-testid=settings-unsaved-save]');
		const discard = page.locator('[data-testid=settings-unsaved-discard]');
		const free = async (loc) => {
			const b = await loc.boundingBox();

			return page.evaluate(([x, y, testid]) => document.elementFromPoint(x, y)?.closest(`[data-testid=${testid}]`) !== null, [b.x + b.width / 2, b.y + b.height / 2, await loc.getAttribute('data-testid')]);
		};

		check(`${width}: nothing covers Save and Discard`, (await free(save)) && (await free(discard)));
		if (touch) {
			check(`${width}: Save and Discard are at least 44px tall`, (await save.boundingBox()).height >= 44 && (await discard.boundingBox()).height >= 44);
		}
		check(`${width}: no overflow with the bar`, await overflow(page));

		await discard.click();
		await page.waitForSelector(BAR, { state: 'detached', timeout: 5000 });
		check(`${width}: Discard hides the bar`, true);
		check(`${width}: Discard puts the saved value back`, (await system.inputValue()) === '');
		check(`${width}: Discard saved nothing`, !config().systemMessage);

		// 4. leaving Settings and coming back keeps the edit
		await system.fill('Answer in French');
		await page.waitForSelector(BAR);
		// Connectors is a page of its own (in-app navigation, no reload): go there and Back
		await page.evaluate(() => { window.__marker = 1; });
		await page.getByRole('button', { name: /^Connectors$/ }).first().click();
		await page.waitForFunction(() => location.hash.includes('connectors'), null, { timeout: 10000 });
		await page.evaluate(() => history.back());
		await page.waitForSelector('#systemMessage', { timeout: 15000 });
		check(`${width}: Back from the other page was in-app (no reload)`, await page.evaluate(() => window.__marker === 1));
		check(`${width}: an unsaved edit is kept after leaving Settings`, (await page.locator(BAR).count()) === 1 && (await page.locator('#systemMessage').inputValue()) === 'Answer in French');

		// 5. Save writes it, hides the bar, and it survives a reload
		await page.locator('[data-testid=settings-unsaved-save]').click();
		await page.waitForSelector(BAR, { state: 'detached', timeout: 5000 });
		check(`${width}: Save hides the bar`, true);
		check(`${width}: Save wrote the system message`, config().systemMessage === 'Answer in French');
		await page.reload();
		await settings(page);
		check(`${width}: the saved system message is there after a reload`, (await page.locator('#systemMessage').inputValue()) === 'Answer in French');
		check(`${width}: the checkbox kept its value after a reload`, (await page.locator('#liveMarkdownPreview').getAttribute('aria-checked')) === String(!before));

		// put the file back for the next width
		await page.locator('#systemMessage').fill('');
		await page.locator('[data-testid=settings-unsaved-save]').click();
		await page.waitForSelector(BAR, { state: 'detached', timeout: 5000 });
		await app.close();
	}
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
}
const passed = results.filter(Boolean).length;

console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
