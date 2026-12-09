// The Swift helper on its own, without Electron and without any macOS permission being granted:
// it builds, only answers a caller with the token that comes from the right program, refuses the never-list,
// and reports honestly what permission it lacks.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// This test starts the REAL helper app, and macOS then asks the person for permission to control the Mac. So it only runs
// when asked for: MARGIN_COMPUTER_TEST=1 node test/computer-helper.mjs
if (process.env.MARGIN_COMPUTER_TEST !== '1') {
	console.log('skipped: it starts the real helper (macOS would show a permission prompt). Run with MARGIN_COMPUTER_TEST=1.');
	process.exit(0);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-test-'));
process.env.MARGIN_COMPUTER_DIR = home;
const require = createRequire(import.meta.url);
const { createHelper } = require('../computer/helper-client.js');
const { DENIED_BUNDLES } = require('../computer/policy.js');

const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));
const raw = (sock, body) => new Promise((resolve) => {
	const c = net.connect(sock);
	let d = '';

	c.on('connect', () => c.write(body + '\n'));
	c.on('data', (x) => (d += x));
	c.on('close', () => resolve(d));
	c.on('error', () => resolve('ERR'));
	setTimeout(() => { c.destroy(); resolve(d); }, 4000);
});

const helper = createHelper({ allowPeers: [process.execPath], deny: DENIED_BUNDLES });
try {
	await helper.start();
	const sock = path.join(home, 'computer.sock');

	check('the helper app was built with its own identity', fs.existsSync(path.join(home, 'MarginComputer.app/Contents/MacOS/MarginComputer')) && fs.readFileSync(path.join(home, 'MarginComputer.app/Contents/Info.plist'), 'utf8').includes('app.margin.computer'));
	check('the socket is private to this user (0600)', (fs.statSync(sock).mode & 0o777) === 0o600);
	check('the token is not left on disk once the helper has it (another program of this user cannot read it)', !fs.existsSync(path.join(home, 'computer.token')));

	const status = await helper.request('status');
	check('status answers and says honestly which permissions are missing', status.ok === true && typeof status.accessibility === 'boolean' && typeof status.screenRecording === 'boolean', JSON.stringify(status));
	console.log('     accessibility:', status.accessibility, ' screenRecording:', status.screenRecording);

	check('a caller without the token is refused', JSON.parse(await raw(sock, JSON.stringify({ cmd: 'status' }))).error === 'refused');
	check('a caller with a wrong token is refused', JSON.parse(await raw(sock, JSON.stringify({ token: 'x'.repeat(48), cmd: 'status' }))).error === 'refused');
	check('garbage is refused, not crashed on', (await raw(sock, 'not json')).includes('refused') && (await helper.alive()));

	const apps = await helper.request('apps');
	check('lists running apps (Finder is always running) and leaves out the never-list', apps.ok && apps.apps.some((a) => a.bundleId === 'com.apple.finder') && !apps.apps.some((a) => DENIED_BUNDLES.includes(a.bundleId)), JSON.stringify(apps).slice(0, 300));

	const terminal = await helper.request('open', { bundleId: 'com.apple.Terminal' });
	check('the helper refuses to open Terminal even if asked directly', terminal.ok === false && /may not operate/.test(terminal.error), JSON.stringify(terminal));
	const none = await helper.request('open', { name: 'No Such App 12345' });
	check('opening an app that is not installed says so', none.ok === false && /no app named/.test(none.error), JSON.stringify(none));
	const unknown = await helper.request('format-the-disk');
	check('an unknown command is refused', unknown.ok === false && /unknown command/.test(unknown.error));

	if (!status.accessibility) {
		const click = await helper.request('click', { pid: 1, x: 1, y: 1 });
		check('without Accessibility permission an action is refused with instructions', click.ok === false && /Accessibility permission/.test(click.error), JSON.stringify(click));
	}
	const typeIntoSelf = await helper.request('snapshot', { pid: process.pid });
	check('it will not act on a program it was not given an app for', typeIntoSelf.ok === false, JSON.stringify(typeIntoSelf).slice(0, 200));
} catch (error) {
	console.log('FAIL', error);
	results.push(false);
} finally {
	await helper.stop();
	// a second helper that only trusts some other program: our connection must be refused
	const other = createHelper({ allowPeers: ['/usr/bin/true'], deny: DENIED_BUNDLES });
	const wrongPid = createHelper({ allowPid: 1, deny: DENIED_BUNDLES });
	try {
		await other.start();
		check('(should not get here) a helper that trusts another program answered us', false);
	} catch {
		check('a helper that trusts only another program refuses this program', true);
	}
	await other.stop();
	try {
		await wrongPid.start();
		check('(should not get here) a helper that trusts another process answered us', false);
	} catch {
		check('a helper that trusts only another PROCESS (same program, different pid) refuses this one', true);
	}
	await wrongPid.stop();
	fs.rmSync(home, { recursive: true, force: true });
}
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length}`);
process.exit(passed === results.length ? 0 : 1);
