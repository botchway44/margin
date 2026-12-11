// C-90 step 3, in the real app: a Mac with the tools but NO model file opens the first-run page (not the setup page, not the chat), the store is started
// ALONE (ONLY=store run.sh), the model is not, and the page has the bridge: state() answers the screen, and a click that only changes the screen works.
// Throwaway: ports 18123/18124, a temp HOME and data folder, a PATH of fake llama-server and uv, a FAKE run.sh that records each start and serves a fake store.
// No visuals are checked (the screens are step 4). Never touches 8123/8124 or ~/.margin.
import { electron } from './helpers/launch.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-bridge-')));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await sleep(300); } return false; };
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };

const home = path.join(tmp, 'home');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(home); fs.mkdirSync(bin);
for (const name of ['llama-server', 'uv']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const server = path.join(tmp, 'fake-store.py');
fs.writeFileSync(server, `import json, sys\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\nIDLE = {"state":"idle","id":"","doneBytes":0,"totalBytes":0,"bytesPerSecond":0,"secondsLeft":None,"message":"","path":None,"summary":None,"active":""}\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = json.dumps(IDLE if self.path == '/api/downloads/status' else {"ok": True, "path": None, "recent": []}).encode()\n        self.send_response(200); self.send_header('content-type','application/json'); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()\n`);
const record = path.join(tmp, 'starts.log');
const fake = path.join(tmp, 'run.sh');
fs.writeFileSync(fake, `#!/bin/bash\necho "$ONLY" >> ${JSON.stringify(record)}\ncase "$ONLY" in store) exec python3 ${JSON.stringify(server)} 18124;; *) exit 1;; esac\n`, { mode: 0o755 });
const starts = () => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean) : []);
const killPort = (port) => { const pid = pidOn(port); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };

let app;
try {
	check('ports 18123/18124 are free before the test', !pidOn(18123) && !pidOn(18124));
	app = await electron.launch({
		args: [dir],
		env: {
			...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake,
			MARGIN_DATA_DIR: path.join(tmp, 'data'), MARGIN_TEST: '1', MARGIN_PROBE: JSON.stringify({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 212 * 1024 ** 3, arch: 'arm64', chip: 'Apple M2' })
		}
	});
	const page = await app.firstWindow();

	check('the window shows the first-run page', await until(async () => page.url().endsWith('/firstrun/firstrun.html')));
	check('the store was started alone, once (ONLY=store), and the model was not', await until(async () => starts().length > 0) && JSON.stringify(starts()) === '["store"]');
	const keys = await page.evaluate(() => Object.keys(window.desktop?.firstrun ?? {}).sort());
	check('the page has the bridge: state, start, pause, resume, cancel, skip, pickFile, checkAgain (and go)', JSON.stringify(keys) === JSON.stringify(['cancel', 'checkAgain', 'go', 'pause', 'pickFile', 'resume', 'skip', 'start', 'state']));
	check('the chat bridge is still there beside it', await page.evaluate(() => typeof window.desktop.workspace === 'function'));
	let screen = null;
	await until(async () => { screen = await page.evaluate(() => window.desktop.firstrun.state()); return screen?.screen === 'suggest'; });
	check('state(): screen A suggests the 12B model with the summary helper', screen?.screen === 'suggest' && screen.data.chatId === 'medium' && screen.data.summaryId === 'summary');
	check('the page text shows it (the placeholder view reads the bridge)', await until(async () => (await page.locator('[data-testid="firstrun-state"]').textContent()).includes('"screen":"suggest"')));
	await page.evaluate(() => window.desktop.firstrun.go('chooseAnother'));
	const b = await page.evaluate(() => window.desktop.firstrun.state());
	check('a click that only changes the screen opens the list (screen B)', b.screen === 'choose' && b.data.rows.length >= 5);
	const refused = await page.evaluate(() => window.desktop.firstrun.go('format-the-disk'));
	check('an unknown action is refused', refused?.ok === false);
	const setupPage = await page.evaluate(() => document.title);
	check('it is not the old setup page', !/setup/i.test(setupPage));
} finally {
	if (app) await app.close().catch(() => {});
	for (const p of [18123, 18124]) killPort(p);
	fs.rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
