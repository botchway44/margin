// A chat store started BEFORE an app update answers with old code. The app compares the store's build id (/health)
// with the one it ships, asks once ("older than this app. Restart it?"), and only restarts on the click.
// Everything here is throwaway: spare ports 18123/18124, temp data folders, a store with a FAKE older build id.
// MARGIN_STALE_ANSWER answers the native dialog (a test cannot click it). Never touches the live store or ports 8123/8124.
import { _electron as electron } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const dir = path.resolve(import.meta.dirname, '..');
const root = path.resolve(dir, '..');
const { sourceBuildId, STORE_SRC } = createRequire(import.meta.url)('../stale.js');
const expected = sourceBuildId(STORE_SRC(root));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-stale-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const health = async (port) => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json(), () => null);
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };
const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 300)); } return false; };

const storeArgs = [
	'--port', '18124', '--no-sandbox', '--no-schedule', '--traces-url', '', '--db', `${tmp}/c.db`, '--prefs-file', `${tmp}/prefs.json`,
	'--memory-dir', `${tmp}/memory`, '--workspace-file', `${tmp}/workspace.json`, '--episodes-dir', `${tmp}/episodes`, '--notes-dir', `${tmp}/notes`,
	'--log-dir', `${tmp}/logs`, '--chats-dir', `${tmp}/chats`, '--notebook-dir', `${tmp}/notebooks`, '--summarizer-file', `${tmp}/summarizer.json`
];
const fake = path.join(tmp, 'run.sh');
// what run.sh does for ONLY=store (the real one needs a model); the new store has no fake build id
fs.writeFileSync(fake, `#!/bin/bash\n[ "$ONLY" = store ] || exit 1\ncd ${JSON.stringify(path.join(root, 'store'))} && exec uv run -q chatstore ${storeArgs.map((a) => JSON.stringify(a)).join(' ')}\n`, { mode: 0o755 });
const modelSrv = path.join(tmp, 'model.py');
fs.writeFileSync(modelSrv, `import sys, json\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = b'{"ok":true}' if self.path == '/health' else b'<title>fake chat</title>ok'\n        self.send_response(200); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', 18123), H).serve_forever()\n`);

const procs = [];
const start = (cmd, args, opts = {}) => { const p = spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts }); procs.push(p); return p; };
const launch = (answer) => electron.launch({
	executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
	args: [dir, `--user-data-dir=${fs.mkdtempSync(path.join(tmp, 'profile-'))}`],
	env: { ...process.env, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake, MARGIN_STALE_ANSWER: answer }
});

try {
	check('ports 18123/18124 are free before the test', !pidOn(18123) && !pidOn(18124));
	start('python3', [modelSrv]);
	start('uv', ['run', '-q', 'chatstore', ...storeArgs, '--build-id', 'old000000000'], { cwd: path.join(root, 'store') });
	check('the throwaway store is up and reports the FAKE older build', await until(async () => (await health(18124))?.build === 'old000000000'));
	check('the fake model is up', await until(async () => (await health(18123))?.ok === true));
	const oldPid = pidOn(18124);
	const modelPid = pidOn(18123);
	const decoy = start('python3', ['-c', 'import http.server as h;h.HTTPServer(("127.0.0.1",18125),h.SimpleHTTPRequestHandler).serve_forever()']);

	// 1. Not now: the app opens and works, the store is NOT touched
	let app = await launch('later');
	let page = await app.firstWindow();
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 60000 });
	await new Promise((r) => setTimeout(r, 4000));
	check('1a: the app expects the build of the store source it ships', (await app.evaluate(() => global.__desktop.services.run('build'))).state === 'stale');
	check('1b: Not now left the old store running, same process', pidOn(18124) === oldPid && (await health(18124))?.build === 'old000000000');
	check('1c: the app still shows the chat page', page.url().startsWith('http://127.0.0.1:18123'));
	const status = await app.evaluate(() => global.__desktop.services.run('status'));
	check('1d: Home > Systems keeps the reminder (the store row says it is older)', status.store.stale === true && /older/i.test(status.store.detail));
	await app.close();

	// 2. Restart: only the chat store is restarted, onto this app's build
	app = await launch('restart');
	page = await app.firstWindow();
	check('2a: the store came back on the build this app ships', await until(async () => (await health(18124))?.build === expected, 90000));
	check('2b: it is a new process', pidOn(18124) !== oldPid && pidOn(18124) > 0);
	check('2c: the model server was not touched', pidOn(18123) === modelPid);
	check('2d: an unrelated program on another port was not touched', pidOn(18125) === decoy.pid);
	await app.close();
} finally {
	for (const port of [18123, 18124, 18125]) { const p = pidOn(port); if (p) try { process.kill(p, 'SIGTERM'); } catch {} }
	for (const p of procs) try { process.kill(-p.pid, 'SIGTERM'); } catch {}
	await new Promise((r) => setTimeout(r, 1500));
	fs.rmSync(tmp, { recursive: true, force: true });
}
check('everything started here is stopped', !pidOn(18123) && !pidOn(18124) && !pidOn(18125));
process.exit(results.every(Boolean) ? 0 : 1);
