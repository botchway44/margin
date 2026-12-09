// C-187: the app starts what is missing when it opens (the store, the model) and brings it back if it dies. The rule is simple:
// if something answers on the port (any HTTP answer, even a 503 "loading") it is running and is NEVER restarted or duplicated;
// if nothing answers it is started with ONLY=<part> run.sh, once per failure, at most 3 times in 10 minutes.
// Everything is throwaway: ports 18123/18124, temp data folder, a FAKE run.sh that records each start. Never touches 8123/8124 or ~/.margin.
import { electron } from './helpers/launch.mjs';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-starts-'));
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await sleep(300); } return false; };
const status = async (port) => fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.status, () => 0);
const pidOn = (port) => { try { return Number(execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n')[0]); } catch { return 0; } };

const server = path.join(tmp, 'fake.py');
fs.writeFileSync(server, `import sys\nfrom http.server import BaseHTTPRequestHandler, HTTPServer\ncode = int(sys.argv[2]) if len(sys.argv) > 2 else 200\nclass H(BaseHTTPRequestHandler):\n    def do_GET(self):\n        body = b'{"ok":true}' if self.path == '/health' else b'<title>fake chat</title>ok'\n        self.send_response(code if self.path == '/health' else 200); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)\n    def log_message(self, *a): pass\nHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()\n`);
const record = path.join(tmp, 'starts.log');
const fake = path.join(tmp, 'run.sh');
fs.writeFileSync(fake, `#!/bin/bash\necho "$ONLY" >> ${JSON.stringify(record)}\ncase "$ONLY" in store) exec python3 ${JSON.stringify(server)} 18124;; model) exec python3 ${JSON.stringify(server)} 18123;; *) exit 1;; esac\n`, { mode: 0o755 });
const starts = () => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').split('\n').filter(Boolean) : []);
const reset = () => fs.rmSync(record, { force: true });

const mine = [];
const spawnFake = (port, code = 200) => { const p = spawn('python3', [server, String(port), String(code)], { stdio: 'ignore', detached: true }); mine.push(p.pid); return p; };
const killPort = (port) => { const pid = pidOn(port); if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
const launch = () => electron.launch({
	args: [dir],
	env: { ...process.env, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake, MARGIN_DATA_DIR: path.join(tmp, 'data'), MARGIN_STALE_ANSWER: 'later' }
});
const onChat = async (app) => { const page = await app.firstWindow(); return until(() => page.url().startsWith('http://127.0.0.1:18123'), 40000); };
const scenario = async (name, body) => { console.log(`\n# ${name}`); reset(); let app; try { app = await body(); } finally { if (app) await app.close().catch(() => {}); for (const p of [18123, 18124]) killPort(p); await sleep(500); } };

try {
	check('ports 18123/18124 are free before the test', !pidOn(18123) && !pidOn(18124));

	await scenario('model up, store down at open: the store is started once, the window reaches the chat', async () => {
		spawnFake(18123);
		await until(async () => (await status(18123)) === 200);
		const app = await launch();
		check('the store came up', await until(async () => (await status(18124)) === 200));
		check('the window reached the chat', await onChat(app));
		check('the store was started exactly once, by ONLY=store, and the model never', JSON.stringify(starts()) === '["store"]');
		return app;
	});

	await scenario('store killed while the app runs: restarted, at most 3 times', async () => {
		spawnFake(18123); spawnFake(18124);
		await until(async () => (await status(18124)) === 200);
		const app = await launch();
		await onChat(app);
		check('nothing was started while both were running', starts().length === 0);
		for (let n = 1; n <= 3; n++) {
			killPort(18124);
			const back = await until(async () => (await status(18124)) === 200, 45000);
			check(`kill ${n}: the watchdog restarted the store`, back && starts().length === n);
			await sleep(4000); // let the app see it healthy (a store that dies within a second of its restart is not the case under test)
			if (!back || starts().length !== n) console.log('   starts:', JSON.stringify(starts()), 'port', pidOn(18124), fs.existsSync(path.join(tmp, 'data/logs/desktop.log')) ? fs.readFileSync(path.join(tmp, 'data/logs/desktop.log'), 'utf8').split('\n').filter((l) => !/bridge|schedule/.test(l)).slice(-12).join(' / ') : 'nolog');
		}
		killPort(18124);
		await sleep(30000);
		check('the 4th death inside 10 minutes is NOT restarted (bounded), and the model was never started', starts().length === 3 && (await status(18124)) === 0 && !starts().includes('model'));
		return app;
	});

	await scenario('model killed while the app runs: restarted once, the store left alone', async () => {
		spawnFake(18123); spawnFake(18124);
		await until(async () => (await status(18124)) === 200);
		const app = await launch();
		await onChat(app);
		const storePid = pidOn(18124);
		killPort(18123);
		check('the model came back', await until(async () => (await status(18123)) === 200, 45000));
		check('started once, by ONLY=model', JSON.stringify(starts()) === '["model"]');
		check('the store was not touched', pidOn(18124) === storePid);
		return app;
	});

	await scenario('a model that is LOADING (503) or started by someone else is never restarted or duplicated', async () => {
		spawnFake(18123, 503); spawnFake(18124);
		await until(async () => (await status(18124)) === 200);
		const app = await launch();
		await sleep(25000);
		check('503 loading: nothing started', starts().length === 0 && (await status(18123)) === 503);
		return app;
	});
} finally {
	for (const pid of mine) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
	for (const p of [18123, 18124]) killPort(p);
	fs.rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
