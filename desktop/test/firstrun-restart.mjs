// C-90 step 3 (review round 2), real Electron: "Try again" after a model that did not start must keep the FIRST-RUN PAGE (no loading screen, no second page load),
// the bridge must keep answering, and the chat must open exactly once when the model finally answers.
// Throwaway: ports 18123/18124, temp HOME and data folder. The "model" is a script NAMED llama-server (the control panel only stops that); it answers /health 503
// until a flag file exists. The "store" says: chat model done (a file the person already had). Never touches 8123/8124 or ~/.margin.
import { electron } from './helpers/launch.mjs';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-restart-')));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };
const pidsOn = (port) => { try { return execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean).map(Number); } catch { return []; } };
const killPorts = () => { for (const port of [18123, 18124]) for (const pid of pidsOn(port)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };

const home = path.join(tmp, 'home');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(home); fs.mkdirSync(bin);
const flag = path.join(tmp, 'model-ok');
const statusFile = path.join(tmp, 'status.json');
fs.writeFileSync(statusFile, JSON.stringify({ state: 'done', id: '', doneBytes: 0, totalBytes: 0, bytesPerSecond: 0, secondsLeft: null, message: 'The model is ready.', path: null, summary: null, active: '' }));
fs.writeFileSync(path.join(bin, 'uv'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
fs.writeFileSync(path.join(bin, 'llama-server'), `#!/usr/bin/env python3
import os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/health':
            ok = os.path.exists(sys.argv[2]); code = 200 if ok else 503
            body = b'{"status":"ok"}' if ok else b'{"error":"loading"}'
        else:
            code, body = 200, b'<title>fake chat</title>ok'
        self.send_response(code); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
`, { mode: 0o755 });
const store = path.join(tmp, 'fake-store.py');
fs.writeFileSync(store, `import sys, json\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = open(sys.argv[2], 'rb').read() if self.path == '/api/downloads/status' else json.dumps({"ok": True, "path": None, "recent": []}).encode()\n        self.send_response(200); self.send_header('content-type','application/json'); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()\n`);
const record = path.join(tmp, 'starts.log');
const fake = path.join(tmp, 'run.sh');
fs.writeFileSync(fake, `#!/bin/bash\necho "$ONLY" >> ${JSON.stringify(record)}\ncase "$ONLY" in store) exec python3 ${JSON.stringify(store)} 18124 ${JSON.stringify(statusFile)};; model) exec ${JSON.stringify(path.join(bin, 'llama-server'))} 18123 ${JSON.stringify(flag)};; *) exit 1;; esac\n`, { mode: 0o755 });
const starts = () => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean) : []);

let app;
let failed = false;
try {
	check('ports 18123/18124 are free before the test', !pidsOn(18123).length && !pidsOn(18124).length);
	const launch = (ready = '3000') => electron.launch({
		args: [dir],
		env: {
			...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake, LLAMA_READY_TIMEOUT_MS: ready,
			MARGIN_DATA_DIR: path.join(tmp, 'data'), MARGIN_STALE_ANSWER: 'later', MARGIN_TEST: '1', MARGIN_PROBE: JSON.stringify({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 212 * 1024 ** 3, arch: 'arm64', chip: 'Apple M2' })
		}
	});
	app = await launch();
	const page = await app.firstWindow();
	const urls = [];

	page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) urls.push(frame.url()); });
	const screen = async () => (page.url().endsWith('/firstrun/firstrun.html') ? page.evaluate(() => window.desktop.firstrun.state()).catch(() => null) : null);
	const on = (name) => async () => (await screen())?.screen === name;

	check('first run opens (the model file is "done" but the model is not answering)', await until(async () => page.url().endsWith('/firstrun/firstrun.html')));
	check('the model was started by ONLY=model, once', await until(async () => starts().includes('model')) && starts().filter((x) => x === 'model').length === 1);
	check('the model never answers: "model did not start" with its three actions', await until(on('model-failed'), 30000) && JSON.stringify((await screen()).actions) === JSON.stringify(['tryAgain', 'chooseSmaller', 'openLog']));
	urls.length = 0;
	for (const n of [1, 2]) {
		const before = pidsOn(18123)[0];

		check(`before Try again (${n}) a model is listening`, Boolean(before));
		await page.evaluate(() => window.desktop.firstrun.go('tryAgain'));
		check(`Try again (${n}): the model is restarted (ONLY=model again)`, await until(async () => starts().filter((x) => x === 'model').length === 1 + n, 30000));
		const changed = await until(async () => { const now = pidsOn(18123)[0]; return Boolean(now) && now !== before; }, 20000); // the old one stops, then the new one binds

		check(`Try again (${n}): the OLD model was really stopped and a NEW one listens (the listener's process changed)`, changed);
		check(`Try again (${n}) fails again: still the first-run page, showing model-failed with its actions`, await until(on('model-failed'), 30000) && page.url().endsWith('/firstrun/firstrun.html') && (await screen()).actions.length === 3);
	}
	check('no loading screen and no chat load happened in between', urls.every((u) => !u.includes('starting.html') && !u.startsWith('http://127.0.0.1:18123')));
	check('the bridge still answers', (await screen()) !== null);
	fs.writeFileSync(flag, 'ok'); // the model can load now
	urls.length = 0;
	await page.evaluate(() => window.desktop.firstrun.go('tryAgain')).catch(() => {}); // the page may leave for the chat before the call returns
	check('success: the window opens the chat', await until(async () => page.url().startsWith('http://127.0.0.1:18123'), 40000));
	await sleep(3000); // a second load (the control panel waiting for the model) would show up now
	check('the chat was loaded exactly once, and the loading screen never came back', urls.filter((u) => u.startsWith('http://127.0.0.1:18123')).length === 1 && urls.every((u) => !u.includes('starting.html')));
	await app.close().catch(() => {});
	killPorts();
	await sleep(1500);
	// second start: the model answers at once. The chat must still load exactly once (the first start is quiet too: no waiting-for-the-model reload on top of first run's own)
	fs.rmSync(record, { force: true });
	app = await launch();
	const page2 = await app.firstWindow();
	const urls2 = [];

	page2.on('framenavigated', (frame) => { if (frame === page2.mainFrame()) urls2.push(frame.url()); });
	check('model already healthy: first run hands over to the chat', await until(async () => page2.url().startsWith('http://127.0.0.1:18123'), 40000));
	await sleep(4000);
	check('and the chat was loaded exactly once', urls2.filter((u) => u.startsWith('http://127.0.0.1:18123')).length === 1 && urls2.every((u) => !u.includes('starting.html')));
	await app.close().catch(() => {});
	killPorts();
	await sleep(1500);
	// third start: a llama-server is ALREADY listening and still loading (503) when the app opens (quit and reopen while it loads). First run must wait for it,
	// not call it a stranger, and Try again is not offered; the same process (no restart) then becomes the chat's model.
	fs.rmSync(flag, { force: true });
	fs.rmSync(record, { force: true });
	const loading = spawn(path.join(bin, 'llama-server'), ['18123', flag], { stdio: 'ignore' });

	check('a loading llama-server holds the model port before the app opens', await until(async () => pidsOn(18123).includes(loading.pid), 15000));
	app = await launch('60000');
	const page3 = await app.firstWindow();
	const urls3 = [];

	page3.on('framenavigated', (frame) => { if (frame === page3.mainFrame()) urls3.push(frame.url()); });
	const screen3 = async () => (page3.url().endsWith('/firstrun/firstrun.html') ? page3.evaluate(() => window.desktop.firstrun.state()).catch(() => null) : null);

	check('first run opens on "starting" (not model-failed)', await until(async () => (await screen3())?.screen === 'starting', 30000));
	await sleep(5000);
	const waiting = await screen3();
	check('still "starting" five seconds later: no "something else" reason, no failure', waiting?.screen === 'starting');
	check('nothing was started or restarted: the loading model keeps its process', !starts().includes('model') && pidsOn(18123)[0] === loading.pid);
	fs.writeFileSync(flag, 'ok');
	check('once it is healthy the chat opens', await until(async () => page3.url().startsWith('http://127.0.0.1:18123'), 40000));
	await sleep(3000);
	check('the chat was loaded once and the same model process serves it', urls3.filter((u) => u.startsWith('http://127.0.0.1:18123')).length === 1 && pidsOn(18123)[0] === loading.pid);
	await app.close().catch(() => {});
	try { process.kill(loading.pid, 'SIGKILL'); } catch { /* gone */ }
} catch (error) {
	failed = true;
	console.log('FAIL', error.message);
} finally {
	if (app) await app.close().catch(() => {});
	killPorts();
	fs.rmSync(tmp, { recursive: true, force: true });
}
const bad = results.filter((r) => !r).length;
console.log(`\n${results.length - bad}/${results.length} passed`);
process.exit(failed || bad ? 1 : 0);
