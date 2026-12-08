// Starts the PACKAGED Margin.app on throwaway data and checks it comes up: a window opens, its title is Margin,
// and with no llama.cpp or model under the temporary HOME it shows the setup screen. Never touches your own data,
// ports 8123/8124 or profile (spare ports, a new HOME and a new user-data folder).
//   node scripts/release-smoke.mjs <path to Margin.app>
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const app = process.argv[2];
const bin = app && path.join(app, 'Contents/MacOS/Margin');
if (!bin || !fs.existsSync(bin)) {
	console.error(`usage: release-smoke.mjs <Margin.app> (no ${bin})`);
	process.exit(2);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-smoke-home-'));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-smoke-data-'));
const env = { PATH: '/usr/bin:/bin', HOME: home, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124' };
const up = (port) => fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
let failed = false;
const check = (name, ok) => { console.log(ok ? 'ok  ' : 'FAIL', name); failed ||= !ok; };

check('spare ports are free before launch', !(await up(18123)) && !(await up(18124)));
const electronApp = await electron.launch({ executablePath: bin, args: [`--user-data-dir=${data}`, "--use-mock-keychain"], env, timeout: 60000 });
try {
	const win = await electronApp.firstWindow();
	await win.waitForSelector('[data-testid="setup"]', { timeout: 30000 }).catch(() => {});
	const title = await win.title();
	check(`window title is Margin setup or Margin (got "${title}")`, /^Margin/.test(title));
	check('setup screen shown (no model under the temp HOME)', (await win.locator('[data-testid="setup"]').count()) === 1);
	const packaged = await electronApp.evaluate(({ app }) => app.isPackaged);
	check('it is the packaged app', packaged === true);
	const name = await electronApp.evaluate(({ app }) => app.getName());
	check(`app name is Margin (got "${name}")`, name === 'Margin');
} finally {
	await electronApp.close().catch(() => {});
	fs.rmSync(home, { recursive: true, force: true });
	fs.rmSync(data, { recursive: true, force: true });
}
check('nothing left on the spare ports', !(await up(18123)) && !(await up(18124)));
process.exit(failed ? 1 : 0);
