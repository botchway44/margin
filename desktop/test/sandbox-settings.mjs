// The Sandbox settings tab, in the real app against the real store: flip the internet switch both ways.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const mode = async () => (await (await fetch(`${STORE}/api/sandbox`)).json()).mode;
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const original = await mode();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.evaluate(() => { location.hash = '#/settings'; location.reload(); });
	await page.waitForTimeout(4000);
	await page.getByText('Sandbox', { exact: true }).first().click();
	await page.getByText('Sandbox machine').first().waitFor({ timeout: 15000 });
	await page.getByRole('radio').first().waitFor({ timeout: 15000 }); // the status loads a moment after the tab
	check('the tab opens and shows the machine status', (await page.getByText('Machine:').count()) > 0 || (await page.getByText('Docker is not running').count()) > 0);
	check('it lists both choices', (await page.getByRole('radio').count()) === 2);
	await page.screenshot({ path: path.join(os.tmpdir(), 'sandbox-tab-1.png') });
	check('the shown choice is the store\'s current one', (await page.getByRole('radio', { checked: true }).count()) === 1);

	await page.getByText('Package sites only').click();
	await page.getByText('Saved. It applies to the next command').waitFor({ timeout: 15000 });
	check('choosing "Package sites only" changed the store to allowlist', (await mode()) === 'allowlist');
	await page.screenshot({ path: path.join(os.tmpdir(), 'sandbox-tab-2.png') });

	await page.getByText('Any public website').click();
	await page.waitForTimeout(2500);
	check('choosing "Any public website" changed it back to open', (await mode()) === 'open');
	await page.getByRole('button', { name: 'Start with a fresh machine' }).click();
	check('the reset button asks before throwing the machine away', (await page.getByText('Everything installed in it is lost').count()) > 0);
	await page.getByRole('button', { name: 'Cancel' }).click();
	check('Cancel leaves the machine alone', (await page.getByText('Everything installed in it is lost').count()) === 0);
} finally {
	await app.close();
	await fetch(`${STORE}/api/sandbox/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: original }) });
	fs.rmSync(profile, { recursive: true, force: true });
}
console.log('mode restored to:', await mode());
process.exit(results.every(Boolean) ? 0 : 1);
