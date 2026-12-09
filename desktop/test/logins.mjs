// The sign-in list and sign-out of the live browser's session, in the real app with a TEMP profile (never the owner's).
// Cookies are set on two fake sites through the same partition the controller uses; no network.
import { electron } from './helpers/launch.mjs';
import { DATA, STORE, UI, UI_RE } from './helpers/stack.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-profile-'));
const app = await electron.launch({ executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'), args: [dir, `--user-data-dir=${profile}`] });
const later = Math.floor(Date.now() / 1000) + 86400;
try {
	const page = await app.firstWindow();
	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate(async ({ session }, expires) => {
		const s = session.fromPartition('persist:agent-browser');
		await s.cookies.set({ url: 'https://www.alpha-test.example/', name: 'SECRETNAME', value: 'SECRETVALUE', expirationDate: expires });
		await s.cookies.set({ url: 'https://mail.alpha-test.example/', name: 'n2', value: 'v2', domain: '.alpha-test.example', expirationDate: expires });
		await s.cookies.set({ url: 'https://beta-test.example/', name: 'n3', value: 'v3', expirationDate: expires });
	}, later);
	const run = (action, args = {}) => page.evaluate(([a, g]) => window.desktop.browser.run(a, g), [action, args]);
	const first = await run('logins');
	const alpha = first.sites.find((s) => s.site === 'alpha-test.example');
	const beta = first.sites.find((s) => s.site === 'beta-test.example');
	check('1: both sites are listed with counts', first.ok && alpha?.cookies === 2 && alpha.hosts === 2 && beta?.cookies === 1);
	check('2: no cookie name or value leaves the main process', !/SECRET|n2|v2|v3/.test(JSON.stringify(first)));
	check('3: a bad site name is refused', (await run('signout', { site: 'Bad Site/..' })).ok === false);
	const out = await run('signout', { site: 'alpha-test.example' });
	check('4: signout removes that site\'s cookies', out.ok && out.removed === 2);
	const second = await run('logins');
	check('5: the other site remains', !second.sites.some((s) => s.site === 'alpha-test.example') && second.sites.some((s) => s.site === 'beta-test.example'));
	const all = await run('signout-all');
	check('6: signout-all clears everything', all.ok && (await run('logins')).sites.length === 0);
} finally {
	await app.close();
	fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(results.every(Boolean) ? 0 : 1);
