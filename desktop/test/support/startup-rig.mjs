// A fake run.sh for the starting-page specs: ONE python process per port, a model on :18741 that answers 503 ("loading") for `loadSeconds` and then 200,
// and a store on :18742. Ports 18741/18742 are this work's own; nothing here touches 8123/8124 or ~/.margin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const MODEL_PORT = 18741;
export const STORE_PORT = 18742;
export const GGUF = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64)]);

export function makeStack({ loadSeconds = 5 } = {}) {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'startup-spec-')));
	const server = path.join(tmp, 'srv.py');
	const runSh = path.join(tmp, 'run.sh');

	fs.writeFileSync(server, `import sys, time, json
from http.server import BaseHTTPRequestHandler, HTTPServer
port = int(sys.argv[1]); born = time.time(); wait = float(sys.argv[2])
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/workspace"): body, code = json.dumps({"path": None, "text": "", "recent": []}).encode(), 200
        else: body, code = (b"<title>fake chat</title>ok", 200) if time.time() - born >= wait else (b"loading", 503)
        self.send_response(code); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", port), H).serve_forever()
`);
	fs.writeFileSync(runSh, `#!/bin/bash\npython3 ${JSON.stringify(server)} ${STORE_PORT} 0 &\npython3 ${JSON.stringify(server)} ${MODEL_PORT} ${loadSeconds} &\nwait\n`, { mode: 0o755 });

	return { tmp, runSh };
}

/** The pids listening on a port, killed: ONLY the two ports this work owns, and only by the spec that started them. */
export function killOwnPorts() {
	for (const port of [MODEL_PORT, STORE_PORT]) {
		try {
			for (const pid of execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean)) {
				try { process.kill(Number(pid), 'SIGKILL'); } catch { /* gone */ }
			}
		} catch { /* nothing listens */ }
	}
}

export const portBusy = (port) => { try { return execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().trim().length > 0; } catch { return false; } };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
