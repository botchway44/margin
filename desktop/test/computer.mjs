// Computer control through the real desktop app, with no macOS permission granted: everything the person decides
// (approval, the never-list, the kill switch, pace) is checked in the main process before the helper is ever asked.
// What needs a granted permission (really clicking, typing, seeing the screen) cannot be checked here; see the README.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const allowHome = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-allow-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`], env: { ...process.env, MARGIN_COMPUTER_DIR: allowHome } });
const run = (action, args = {}) => app.evaluate((_e, [a, g]) => global.__desktop.computerControl.run(a, g), [action, args]);
// the approval dialog is replaced by a script that records what it was asked and answers as told
const answer = (allow, always = false) => app.evaluate((_e, [al, aw]) => { global.__asked = []; global.__desktop.computerControl.setConfirm(async (r) => (global.__asked.push(r), { allow: al, always: aw, bundleId: r.bundleId })); }, [allow, always]);
const asked = () => app.evaluate(() => global.__asked);

try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await page.waitForTimeout(3000);

	const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
	check('the app menu has a Computer menu', labels.includes('Computer'), labels.join(','));
	const items = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === 'Computer').submenu.items.map((i) => i.label));
	check('it offers permissions setup and a stop switch', items.includes('Set Up Permissions…') && items.includes('Stop Computer Control'), items.join(','));

	const status = await run('status');
	check('status is honest about permissions', status.ok === true && typeof status.accessibility === 'boolean', JSON.stringify(status));
	console.log('     accessibility:', status.accessibility, ' screenRecording:', status.screenRecording);

	await answer(true);
	if (!status.accessibility) {
		const r = await run('apps');
		check('without Accessibility permission the model is told how to fix it, not left guessing', r.ok === false && /Accessibility permission/.test(r.error) && /Set Up Permissions/.test(r.error), JSON.stringify(r));
		check('and nothing was asked of the person for it', (await asked()).length === 0);
	}

	const viaBridge = await page.evaluate(() => window.desktop.computer.run('status', {}));
	check('the chat page reaches it through the preload bridge', viaBridge.ok === true, JSON.stringify(viaBridge));

	// the never-list, by name and by bundle id, whatever the person would answer
	for (const name of ['Terminal', 'System Settings', 'Keychain Access', 'com.apple.Terminal', 'com.1password.1password']) {
		const r = await run('open', { app: name });
		check(`refuses to open ${name}`, r.ok === false, JSON.stringify(r));
	}
	check('and never even asked the person about them', (await asked()).length === 0);

	// the kill switch
	await app.evaluate(() => global.__desktop.computerControl.stop('test'));
	const stopped = await run('apps');
	check('after Stop the model is told to stop and not retry', stopped.ok === false && /stopped computer control/.test(stopped.error), JSON.stringify(stopped));
	check('the status says it is stopped', (await run('status')).stopped === true);
	await app.evaluate(() => global.__desktop.computerControl.allowAgain());
	check('allowing again clears it', (await run('status')).stopped === false);

	// the bridge refuses a caller that is not the chat page
	const other = await app.evaluate(async ({ BrowserWindow }, preload) => {
		const w = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true } });

		await w.loadURL('data:text/html,<p>x</p>');
		const r = await w.webContents.executeJavaScript("window.desktop && window.desktop.computer ? window.desktop.computer.run('status', {}) : 'no bridge'");

		w.destroy();

		return r;
	}, path.join(dir, 'preload.js'));
	check('another window of the app, even with the same preload, is refused', other.ok === false && other.error === 'not allowed', JSON.stringify(other));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await app.close();
	fs.rmSync(allowHome, { recursive: true, force: true });
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
