// A whole throwaway first run for a real-Electron spec: a REAL chat store (python, the store's own downloader) fed by a fake Hugging Face,
// a fake llama-server that answers /health only once a flag file exists, a fake run.sh that starts each of them alone, a temp HOME and data folder.
// Ports 18723 (model and chat page) and 18724 (store) belong to the spec using this file; it never touches 8123/8124 or ~/.margin.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { electron } from '../helpers/launch.mjs';
import { startFakeHF } from './fake-hf.mjs';

export const UI = 18723;
export const STORE = 18724;
export const MIB = 1 << 20;
export const WIDTHS = [1440, 1024, 768, 390];
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = path.resolve(import.meta.dirname, '../..');
const SRC = path.resolve(dir, '../store/src');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const pidsOn = (port) => { try { return execFileSync('/usr/sbin/lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean).map(Number); } catch { return []; } };
export const portsBusy = () => [UI, STORE].some((p) => pidsOn(p).length);
export const killPorts = () => { for (const port of [UI, STORE]) for (const pid of pidsOn(port)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };

const FAKE_LLAMA = `#!/usr/bin/env python3
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
PAGE = b'<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Margin chat</title><body style="font:16px system-ui;margin:24px"><h1>Chat</h1><p>You: Hello</p><p data-testid=reply id=reply>...</p><script>fetch("/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[{role:"user",content:"Hello"}]})}).then(r=>r.json()).then(j=>{document.getElementById("reply").textContent="Model: "+j.choices[0].message.content})</script>'
class H(BaseHTTPRequestHandler):
    def send(self, code, body, kind='application/json'):
        self.send_response(code); self.send_header('content-type', kind); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == '/health':
            ok = os.path.exists(sys.argv[2])
            self.send(200 if ok else 503, b'{"status":"ok"}' if ok else b'{"error":{"message":"Loading model","code":503}}')
        else:
            self.send(200, PAGE, 'text/html')
    def do_POST(self):
        self.rfile.read(int(self.headers.get('content-length') or 0))
        self.send(200, json.dumps({"choices": [{"message": {"role": "assistant", "content": "Hello! I am ready."}}]}).encode())
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
`;

/**
 * makeWorld({ chatMiB, summaryMiB, pace, dataDir, readyTimeoutMs }) -> { tmp, data, hf, flag, launch(), status(), modelsDir, stop() }
 * `flag`: write this file and the fake model answers /health 200 (until then it answers 503, "loading").
 */
export async function makeWorld({ chatMiB = 2, summaryMiB = 3, pace = 120, dataDir = null, readyTimeoutMs = 600000 } = {}) {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-progress-')));
	const data = dataDir || path.join(tmp, 'data');
	const home = path.join(tmp, 'home');
	const bin = path.join(tmp, 'bin');
	const files = { 'chat.gguf': crypto.randomBytes(chatMiB * MIB), 'helper.gguf': crypto.randomBytes(summaryMiB * MIB) };
	const row = (id, role, tier, name) => ({ id, label: id, role, tier, repo: 't/r', license: 'Apache-2.0', context: 8192, files: [{ name, bytes: files[name].length, sha256: sha(files[name]) }] });
	const hf = await startFakeHF({ files, pace });
	const flag = path.join(tmp, 'model-ok');

	for (const d of [data, home, bin]) fs.mkdirSync(d, { recursive: true });
	fs.writeFileSync(path.join(tmp, 'catalog.json'), JSON.stringify({ entries: [row('medium', 'chat', 'medium', 'chat.gguf'), row('small', 'chat', 'small', 'chat.gguf'), row('summary', 'summary', 'summary', 'helper.gguf')] }));
	fs.writeFileSync(path.join(bin, 'uv'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'llama-server'), FAKE_LLAMA, { mode: 0o755 });
	const python = execFileSync('/usr/bin/env', ['which', 'python3']).toString().trim(); // the store needs the newer python on the developer's PATH (the app's own PATH below is bare)
	const store = `${python} -s -c 'from chatstore.server import main; main()' --port ${STORE} --db ${JSON.stringify(path.join(data, 'chats.db'))} --allow-origin http://127.0.0.1:${UI} --no-sandbox --no-schedule --traces-url ''`;
	const runSh = path.join(tmp, 'run.sh');

	fs.writeFileSync(runSh, `#!/bin/bash
export MARGIN_TEST=1 MARGIN_DATA_DIR=${JSON.stringify(data)} MARGIN_CATALOG_FILE=${JSON.stringify(path.join(tmp, 'catalog.json'))} MARGIN_DOWNLOAD_BASE=${hf.base} PYTHONPATH=${SRC} PYTHONDONTWRITEBYTECODE=1 MARGIN_NO_NOTIFY=1
case "$ONLY" in
  store) exec ${store} ;;
  model) exec ${JSON.stringify(path.join(bin, 'llama-server'))} ${UI} ${JSON.stringify(flag)} ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });

	return {
		tmp, data, hf, flag, modelsDir: path.join(data, 'models'),
		launch: () => electron.launch({
			args: [dir],
			env: {
				...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin`, LLAMA_UI_URL: `http://127.0.0.1:${UI}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE}`, LLAMA_RUN_SH: runSh, LLAMA_READY_TIMEOUT_MS: String(readyTimeoutMs),
				MARGIN_DATA_DIR: data, MARGIN_TEST: '1', MARGIN_PROBE: JSON.stringify({ ramBytes: 24 * 1024 ** 3, freeDiskBytes: 212 * 1024 ** 3, arch: 'arm64', chip: 'Apple M2' })
			}
		}),
		status: async () => (await fetch(`http://127.0.0.1:${STORE}/api/downloads/status`)).json(),
		stop: async () => { killPorts(); await hf.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
	};
}

/** Helpers that read and drive the first-run page the way a person does. */
export function pageTools(page, results, shotsDir, scenario) {
	const check = (name, ok) => { results.push(ok); console.log(ok ? 'ok  ' : 'FAIL', `[${scenario}] ${name}`); };
	const title = () => page.evaluate(() => document.getElementById('title')?.textContent ?? '').catch(() => '');
	const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };
	const onTitle = (re, ms) => until(async () => re.test(await title()), ms);
	const text = () => page.evaluate(() => document.querySelector('main')?.innerText ?? '').catch(() => '');
	const buttons = () => page.evaluate(() => [...document.querySelectorAll('#buttons button, #back button, #rows button')].map((b) => b.textContent.trim().replace(/\s+/g, ' '))).catch(() => []);
	const click = (id) => page.locator(`[data-testid="${id}"]`).click({ timeout: 5000 });
	let n = 0;

	/** Four widths: no sideways scroll, no forbidden word, and a screenshot of THIS state at each. */
	async function shots(state, expectTitle) {
		n += 1;
		const body = await text();
		const bad = [];

		for (const w of WIDTHS) {
			await page.setViewportSize({ width: w, height: 900 });
			await sleep(150);
			const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

			if (wide) bad.push(w);
			await page.screenshot({ path: path.join(shotsDir, `${scenario}-${String(n).padStart(2, '0')}-${state}-${w}.png`) });
		}
		for (const w of [WIDTHS[0], WIDTHS[3]]) { // the same state in dark, at the widest and the narrowest
			await page.emulateMedia({ colorScheme: 'dark' });
			await page.setViewportSize({ width: w, height: 900 });
			await sleep(150);
			await page.screenshot({ path: path.join(shotsDir, `${scenario}-${String(n).padStart(2, '0')}-${state}-dark-${w}.png`) });
		}
		await page.emulateMedia({ colorScheme: 'light' });
		await page.setViewportSize({ width: 1440, height: 900 });
		check(`${state}: ${expectTitle ? `"${expectTitle}", ` : ''}no sideways scroll at 1440, 1024, 768 and 390${bad.length ? ` (overflow at ${bad})` : ''}`, bad.length === 0 && (!expectTitle || (await title()) === expectTitle));
		check(`${state}: no developer words on the page`, !/\bbrew\b|\buv\b|\bTerminal\b|\.gguf|llama\.cpp|llama-server/i.test(body));
	}

	/** Draw a screen from the REAL machine on the REAL page when the store cannot be caught in it (a check that takes milliseconds). The page's own refresh is frozen first (a reload thaws it). */
	async function drawn(look) {
		await page.evaluate((s) => { window.firstrunFreeze = true; window.firstrunRender(s); }, look);
	}

	return { check, title, until, onTitle, text, buttons, click, shots, drawn };
}
