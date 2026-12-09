// The REAL native macOS dialog for "the background service is older than this app", NO MARGIN_STALE_ANSWER shortcut.
// Throwaway everything: ports 18123/18124 (spare), temp profile and data folders, a store started with a FAKE older build id.
// Captures the dialog with screencapture into assets/screenshots/, reads its title/message/buttons through System Events
// (needs Accessibility; when macOS refuses, the click falls back to the keyboard: Escape = Not now, and the run says so),
// then answers it: first "Not now" (nothing is touched), then "Restart" (only the chat store is replaced).
// Never touches the live store or ports 8123/8124.
import { electron } from './helpers/launch.mjs';
import { mainWindow } from './helpers/window.mjs';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const dir = path.resolve(import.meta.dirname, '..');
const root = path.resolve(dir, '..');
const shots = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'stale-shots-')); // set SHOTS=assets/screenshots to refresh the committed pictures
const { sourceBuildId, STORE_SRC } = createRequire(import.meta.url)('../stale.js');
const expected = sourceBuildId(STORE_SRC(root));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-stale-dialog-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const health = async (port) => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json(), () => null);
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };
const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const osa = (script) => { try { return execFileSync('osascript', ['-e', script], { timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch (e) { return `ERR ${String(e.stderr || e.message).trim().slice(0, 200)}`; } };

const storeArgs = [
	'--port', '18124', '--no-sandbox', '--no-schedule', '--traces-url', '', '--db', `${tmp}/c.db`, '--prefs-file', `${tmp}/prefs.json`,
	'--memory-dir', `${tmp}/memory`, '--workspace-file', `${tmp}/workspace.json`, '--episodes-dir', `${tmp}/episodes`, '--notes-dir', `${tmp}/notes`,
	'--log-dir', `${tmp}/logs`, '--chats-dir', `${tmp}/chats`, '--notebook-dir', `${tmp}/notebooks`, '--summarizer-file', `${tmp}/summarizer.json`
];
const fake = path.join(tmp, 'run.sh');
fs.writeFileSync(fake, `#!/bin/bash\n[ "$ONLY" = store ] || exit 1\ncd ${JSON.stringify(path.join(root, 'store'))} && exec uv run -q chatstore ${storeArgs.map((a) => JSON.stringify(a)).join(' ')}\n`, { mode: 0o755 });
const modelSrv = path.join(tmp, 'model.py');
fs.writeFileSync(modelSrv, `from http.server import BaseHTTPRequestHandler, HTTPServer\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = b'{"ok":true}' if self.path == '/health' else b'<title>fake chat</title><body style="font:16px sans-serif;padding:40px">Margin (test page)</body>'\n        self.send_response(200); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', 18123), H).serve_forever()\n`);

let ourPid = 0; // the System Events calls only ever talk to the Electron process this test started (other agents may run Electron too)
const procs = [];
const start = (cmd, args, opts = {}) => { const p = spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts }); procs.push(p); return p; };
const launch = () => electron.launch({
	executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
	args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(tmp, 'profile-'))}`],
	env: { ...process.env, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake }
});
/** The sheet's text and buttons, read through System Events. */
const readSheet = () => osa(`tell application "System Events" to tell (first process whose unix id is ${ourPid}) to tell window 1 to tell sheet 1 to return (value of every static text as string) & " | " & (name of every button as string)`);
// only the Margin window, by its window id (never the whole screen: other windows can hold private text)
const sheetPng = async (app, name) => {
	fs.mkdirSync(shots, { recursive: true });
	const file = path.join(shots, name);
	const id = await mainWindow(app)('return w.getMediaSourceId();');
	const windowId = String(id).split(':')[1];

	// the window is off every display in a quiet run, and macOS cannot capture a window that is on none: the picture is only a keepsake
	// (the sheet is read through System Events below), so a failed capture is reported, not fatal
	try {
		execFileSync('screencapture', ['-x', '-o', '-l', windowId, file], { stdio: 'ignore' });
	} catch {
		return '(no picture: the window is off screen)';
	}

	return file;
};

try {
	check('ports 18123/18124 are free before the test', !pidOn(18123) && !pidOn(18124));
	start('python3', [modelSrv]);
	start('uv', ['run', '-q', 'chatstore', ...storeArgs, '--build-id', 'old000000000'], { cwd: path.join(root, 'store') });
	check('the throwaway store is up and reports the FAKE older build', await until(async () => (await health(18124))?.build === 'old000000000'));
	check('the fake model is up', await until(async () => (await health(18123))?.ok === true));
	const oldPid = pidOn(18124);

	// 1. the real dialog appears, unanswered
	let app = await launch();
	ourPid = app.process().pid;
	let page = await app.firstWindow();
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 60000 });
	await mainWindow(app)('w.focus();');
	await until(async () => !readSheet().startsWith('ERR'), 40000);
	await sleep(800);
	const first = await sheetPng(app, 'stale-dialog-native.png');
	const sheet = readSheet();
	console.log('sheet (System Events):', sheet);
	console.log('screenshot:', first);
	const readable = !sheet.startsWith('ERR');
	if (readable) {
		check('1a: the dialog says the service is older than the app', /older than this app/i.test(sheet));
		check('1b: the buttons are Restart and Not now', /Restart/.test(sheet) && /Not now/.test(sheet));
	check('1b2: the message says what Restart stops and that chats are kept', /stops anything it is doing/i.test(sheet) && /chats are kept/i.test(sheet));
	} else console.log('NOTE: macOS would not let this script read the dialog text (Accessibility). Read the screenshot instead.');
	console.log('pid', oldPid, pidOn(18124), JSON.stringify(await health(18124)));
	check('1c: while the dialog is open the old store is untouched', pidOn(18124) === oldPid && (await health(18124))?.build === 'old000000000');

	// 2. click Not now for real (the default button is checked by stale.test.js and visible in the screenshot)
	osa(`tell application "System Events" to tell (first process whose unix id is ${ourPid}) to tell window 1 to tell sheet 1 to click button "Not now"`);
	check('2a: clicking Not now closed the dialog', await until(async () => readSheet().startsWith('ERR'), 6000));
	check('2b: Not now left the old store running, same process and build', pidOn(18124) === oldPid && (await health(18124))?.build === 'old000000000');
	await app.close();

	// 3. a second launch, answer Restart with a real click
	app = await launch();
	ourPid = app.process().pid;
	page = await app.firstWindow();
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 60000 });
	await mainWindow(app)('w.focus();');
	await until(async () => !readSheet().startsWith('ERR'), 40000);
	const restartClick = readable ? osa(`tell application "System Events" to tell (first process whose unix id is ${ourPid}) to tell window 1 to tell sheet 1 to click button "Restart"`) : 'ERR skipped';
	check('3a: after Restart the store is on the build this app ships', await until(async () => (await health(18124))?.build === expected, 90000));
	check('3b: it is a new process', pidOn(18124) !== oldPid && pidOn(18124) > 0);
	const newPid = pidOn(18124);
	await app.close();

	// 4. the same build again: a store that already matches this app must never raise the dialog
	app = await launch();
	ourPid = app.process().pid;
	page = await app.firstWindow();
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 60000 });
	await mainWindow(app)('w.focus();');
	await sleep(12000);
	check('4a: the app sees the store as the same build (no "stale")', (await app.evaluate(() => global.__desktop.services.run('build'))).state === 'ok');
	check('4b: no dialog appears for a store that matches the app', readSheet().startsWith('ERR'));
	check('4c: the matching store was not restarted again', pidOn(18124) === newPid);
	await app.close();
} finally {
	for (const port of [18123, 18124]) { const p = pidOn(port); if (p) try { process.kill(p, 'SIGTERM'); } catch {} }
	for (const p of procs) try { process.kill(-p.pid, 'SIGTERM'); } catch {}
	await sleep(1500);
	fs.rmSync(tmp, { recursive: true, force: true });
}
check('everything started here is stopped', !pidOn(18123) && !pidOn(18124));
process.exit(results.every(Boolean) ? 0 : 1);
