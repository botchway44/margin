// The Summaries settings screen, in the real app against the real store. It picks Claude, ticks the
// consent box, saves, presses "Test it" (a made-up two-line chat, nothing of the user's is sent), then
// puts the choice back. The store's own file is restored at the end.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { dataDir } = createRequire(import.meta.url)('../datadir.js');

const dir = path.resolve(import.meta.dirname, '..');
const get = async () => (await fetch(`${STORE}/api/summarizer`)).json();
const post = (b) => fetch(`${STORE}/api/summarizer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const file = path.join(dataDir(), 'summarizer.json');
const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	await page.getByText('Summaries', { exact: true }).first().click();
	await page.getByText('Who writes the summaries').waitFor({ timeout: 15000 });
	check('the Summaries screen opens and lists the providers', (await page.getByRole('radiogroup', { name: 'Summary writer' }).getByRole('radio').count()) === 4);
	await page.screenshot({ path: path.join(os.tmpdir(), 'summaries-1.png') });

	await page.getByText('Claude (Anthropic), through Claude Code').click();
	const save = page.getByRole('button', { name: 'Save', exact: true });
	check('Save is off until the consent box is ticked', await save.isDisabled());
	await page.getByRole('button', { name: 'haiku' }).click();
	await page.getByLabel(/I understand that the text of my conversations/).click();
	check('Save turns on after consent', await save.isEnabled());
	await save.click();
	await page.getByText('Saved. The next compaction uses this.').waitFor({ timeout: 10000 });
	const saved = await get();
	check('the store now says Claude, haiku', saved.provider === 'claude' && saved.model === 'haiku' && saved.allowExternal === true);
	await page.screenshot({ path: path.join(os.tmpdir(), 'summaries-2.png') });

	await page.getByRole('button', { name: 'Test it' }).click();
	await page.getByText(/^Works \(claude:haiku\)/).waitFor({ timeout: 120000 });
	const text = await page.getByText(/^Works \(claude:haiku\)/).textContent();
	console.log('        ', text.slice(0, 200));
	check('"Test it" got a real summary from Claude', /green|Pixel/i.test(text));

	await page.getByText('Small local model (loaded when needed)').click();
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.getByText('Saved. The next compaction uses this.').waitFor({ timeout: 10000 });
	check('switching back to the small local model works', (await get()).provider === 'local-small');
} finally {
	await app.close();
	if (before === null) fs.rmSync(file, { force: true });
	else fs.writeFileSync(file, before);
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('config after test:', fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '(none, default)');
process.exit(results.every(Boolean) ? 0 : 1);
