// The app starts run.sh when the servers are down, waits for them, and stops them when it quits.
// Uses a fake run.sh on spare ports, so the real model is not touched.
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dir = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-life-'));
const fake = path.join(tmp, 'run.sh');
const server = path.join(tmp, 'srv.py');

fs.writeFileSync(server, `import sys, time, json
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[1]); time.sleep(float(sys.argv[2]))
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"path": None, "text": "", "recent": []}).encode() if self.path.startswith("/api/workspace") else b"<title>fake chat</title>ok"
        self.send_response(200); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
`);
fs.writeFileSync(fake, `#!/bin/bash\npython3 ${server} 18124 0 &\npython3 ${server} 18123 4 &\nwait\n`, { mode: 0o755 });

// the app only goes to the chat when nothing is missing: give it a model file and the two programs itself, so this passes on any Mac (an empty HOME would open first run)
const model = path.join(tmp, 'fake-model.gguf');
const bin = path.join(tmp, 'fake-llama-server');
const py = path.join(tmp, 'fake-python3');
fs.writeFileSync(model, Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64)]));
for (const f of [bin, py]) fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
const killPorts = () => { for (const port of [18123, 18124]) { try { for (const pid of execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean)) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ } } catch { /* nothing listens */ } } };

const up = async (port) => fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false);
const results = [];
const check = (name, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name));

check('servers are down before the app starts', !(await up(18123)) && !(await up(18124)));
const app = await electron.launch({
	executablePath: path.join(dir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
	args: [dir],
	env: { ...process.env, LLAMA_UI_URL: 'http://127.0.0.1:18123', LLAMA_STORE_URL: 'http://127.0.0.1:18124', LLAMA_RUN_SH: fake, HOME: tmp, MODEL: model, LLAMA_SERVER: bin, MARGIN_PYTHON: py }
});
let failed = false;
try {
	const page = await app.firstWindow();
	await page.waitForTimeout(1500);
	check('shows a loading page while the model loads', (await page.locator('#status').textContent()).length > 0 && page.url().includes('starting.html'));
	await page.waitForURL(/127\.0\.0\.1:18123/, { timeout: 30000 });
	check('opens the chat once both servers answer', await up(18123) && await up(18124));
	check('knows it started the servers', await app.evaluate(() => global.__desktop.state().startedServers));
	await app.close();
	await new Promise((r) => setTimeout(r, 2500));
	check('quitting stopped the servers it started', !(await up(18123)) && !(await up(18124)));
} catch (error) {
	failed = true;
	console.log('FAIL', error.message);
} finally {
	await app.close().catch(() => {});
	killPorts(); // a failed run never leaves fake servers listening on 18123/18124
	fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(!failed && results.every(Boolean) ? 0 : 1);
