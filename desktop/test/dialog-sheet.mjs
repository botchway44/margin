// A page alert answered by the dialog guard must leave NO native sheet on the person's screen (C-389 follow-up). macOS only: the app's windows are counted with CGWindowListCopyWindowInfo
// (test/helpers/watch-windows.swift, which needs no Accessibility permission). A native alert sheet shows up as two more windows and stays until someone clicks OK, even after the page was
// unblocked through the debugger and after its tab closed. Two launches, so the sheet of the positive control cannot disturb the first:
//   1. the guard answers an alert (click), a hover alert, a scroll alert and a confirm: the window count must not move.
//   2. POSITIVE CONTROL: an alert fired with the shim DISARMED (nobody guards the page) must raise the count: if it does not, this probe cannot see a sheet and the first part proves nothing.
// Skips cleanly (exit 0, says so) off macOS or when there is no swiftc at all; a probe that is there but fails to build is a FAILURE. Local fake page only; no real site.
import { electron } from './helpers/launch.mjs';
import { UI_RE } from './helpers/stack.mjs';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : extra));

if (process.platform !== 'darwin') { console.log('skipped: the native alert sheet is a macOS thing'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-sheet-'));
const probe = path.join(tmp, 'watch-windows');

try {
	execFileSync('swiftc', ['-O', path.join(import.meta.dirname, 'helpers/watch-windows.swift'), '-o', probe], { stdio: 'ignore', timeout: 240_000 });
} catch (error) {
	if (error.code === 'ENOENT') { console.log('skipped: swiftc is not available, so the windows cannot be counted'); process.exit(0); }
	console.log('FAIL the window probe did not build:', String(error.message).slice(0, 200));
	process.exit(1);
}
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Sheet</title><div id=o>none</div><button onclick="alert('click alert')">Alert</button> <a href="#h" onmouseover="if(!window.__h){window.__h=1;alert('hover alert')}">Hover me</a> <button onclick="document.getElementById('o').textContent=confirm('sure?')?'yes':'no'">Confirm</button> <button onclick="setTimeout(function(){alert('late alert')},1500)">Late</button> <select onchange="alert('select alert')"><option>one</option><option>two</option></select><div style="height:3000px"></div><script>addEventListener('scroll',function(){if(!window.__s){window.__s=1;alert('scroll alert')}})</script>`)).listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const log = path.join(tmp, 'windows.log');

fs.writeFileSync(log, '');
const watcher = spawn(probe, [String(process.pid), '150'], { stdio: ['ignore', fs.openSync(log, 'a'), 'ignore'] });
const windows = async () => {
	await new Promise((r) => setTimeout(r, 700)); // a few samples after the thing happened
	const lines = fs.readFileSync(log, 'utf8').trim().split('\n');

	return JSON.parse(lines[lines.length - 1]).windows;
};
const launched = [];
const launch = async (env = {}) => {
	const app = await electron.launch({ args: [dir], env: { ...process.env, ...env } });

	launched.push(app);
	const page = await app.firstWindow();

	await page.waitForURL(UI_RE, { timeout: 60000 });
	await app.evaluate(() => { global.__desktop.makeBrowser({ network: { allow: () => true, proxy: false } }); });
	// the agent's chat is the one on screen: browser_show puts its tab in front, and only a tab in front can be hovered (a chat owns its tabs, C-386)
	await app.evaluate(() => global.__testBrowser.run('openChat', { chat: 'sheet' }));

	return app;
};
const runOn = (app) => (action, args = {}, ms = 15_000) => Promise.race([
	app.evaluate((_e, [a, g]) => global.__testBrowser.run(a, g), [action, { chat: 'sheet', report: true, ...args }]),
	new Promise((_, reject) => setTimeout(() => reject(new Error(`${action} took more than ${ms / 1000} s: an alert may be open and nothing answered it`)), ms))
]);

try {
	// 1. the guard answers: the window count does not move
	const app = await launch();
	const run = runOn(app);
	const tab = (await run('open', { url: `${base}/` })).tab;
	const ref = async (t) => Number((await run('snapshot', { tab })).items.find((x) => x.includes(t)).match(/^\[(\d+)\]/)[1]);

	await run('show', { tab });
	const baseline = await windows();

	check('the probe sees the app\'s windows', baseline >= 1, String(baseline));
	for (const [name, act, message] of [
		['a click alert', async () => run('click', { tab, ref: await ref('Alert') }), 'click alert'],
		['a hover alert', async () => run('hover', { tab, ref: await ref('Hover me') }), 'hover alert'],
		['a scroll alert', () => run('scroll', { tab, amount: 300 }), 'scroll alert'],
		['a confirm', async () => run('click', { tab, ref: await ref('Confirm') }), 'sure?']
	]) {
		const r = await act();
		const told = (r.dialogs ?? []).some((d) => d.message === message);

		const now = await windows();

		check(`${name}: answered and told, and no sheet (window count ${now} vs ${baseline} before)`, r.ok !== false && told && now === baseline, JSON.stringify(r).slice(0, 200));
	}
	const counts = await app.evaluate(() => global.__testBrowser.stats().dialogEvents);

	check('the debugger saw no alert, confirm or prompt event (the in-page shim answered them all)', counts.alert === 0 && counts.confirm === 0 && counts.prompt === 0, JSON.stringify(counts));
	await app.process().kill('SIGKILL');

	// 2. positive control: with nothing guarding the page, an alert DOES raise a sheet (the probe can see one)
	// the linger is cut to 300 ms: the alert a click sets for 1.5 s later finds the shim DISARMED, so nothing answers it
	const control = await launch({ LLAMA_BROWSER_DIALOG_LINGER_MS: '300' });
	const runControl = runOn(control);
	const tabControl = (await runControl('open', { url: `${base}/` })).tab;
	const refControl = async (t) => Number((await runControl('snapshot', { tab: tabControl })).items.find((x) => x.includes(t)).match(/^\[(\d+)\]/)[1]);

	await runControl('show', { tab: tabControl });
	const before = await windows();

	await runControl('click', { tab: tabControl, ref: await refControl('Late') });
	await new Promise((r) => setTimeout(r, 2800));
	const during = await windows();

	check(`POSITIVE CONTROL: an alert that finds nobody guarding the page raises the window count (${before} to ${during})`, during > before, `${before} to ${during}`);
	await control.process().kill('SIGKILL'); // the sheet goes with the app
} catch (error) {
	check(`no stuck call: ${error.message}`, false);
} finally {
	watcher.kill();
	for (const app of launched) try { app.process().kill('SIGKILL'); } catch { /* gone */ }
	server.close();
	fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
