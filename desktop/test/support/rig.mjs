// A throwaway Margin for end-to-end specs: its own store (own folder, own port), its own page server (the built UI plus a
// canned llama-server: /props, /models, /tools and the model are answered in the browser, see mockServer), a temp profile and
// a temp data folder. Nothing here touches the real store, ports 8123/8124, or the person's data.
// The UI must be built for the store port:  (cd ui/apps/chat && VITE_STORE_URL=http://127.0.0.1:<storePort> npm run build)
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const desktopDir = path.resolve(import.meta.dirname, '../..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
export const WIDTHS = [1440, 1024, 768, 390];

export const wait = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 250)); } return null; };

export async function startRig({ storePort, uiPort, name }) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
	const dist = path.resolve(desktopDir, '../ui/apps/chat/dist');
	const STORE = `http://127.0.0.1:${storePort}`;
	const UI = `http://127.0.0.1:${uiPort}`;
	const ui = http.createServer((req, res) => {
		const pathname = new URL(req.url, 'http://x').pathname;
		if (pathname === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
		if (pathname === '/slots') return res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
		const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
		if (req.method === 'GET' && file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
			res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
			return fs.createReadStream(file).pipe(res);
		}
		res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
	});
	await new Promise((r) => ui.listen(uiPort, '127.0.0.1', r));
	const t = (n) => path.join(tmp, n);
	const store = spawn('uv', ['run', '-q', 'chatstore', '--port', String(storePort), '--db', t('chats.db'), '--schedule-dir', t('schedule'), '--no-sandbox', '--prefs-file', t('prefs.json'), '--log-dir', t('logs'), '--notebook-dir', t('notebooks'), '--chats-dir', t('chats'), '--notes-dir', t('notes'), '--episodes-dir', t('episodes'), '--summarizer-file', t('summarizer.json'), '--workspace-file', t('workspace.json'), '--memory-dir', t('memory'), '--traces-url', '', '--agent-url', 'http://127.0.0.1:1', '--allow-origin', UI], { cwd: path.resolve(desktopDir, '../store'), stdio: 'ignore' });
	if (!(await wait(async () => fetch(STORE + '/health').then((r) => r.ok).catch(() => false)))) throw new Error('the throwaway store did not start');
	const post = async (p, body) => (await fetch(STORE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
	const get = async (p) => (await fetch(STORE + p)).json();
	const rig = { tmp, STORE, UI, post, get, store, ui };
	rig.stop = async () => {
		store.kill();
		await new Promise((r) => ui.close(r));
		fs.rmSync(tmp, { recursive: true, force: true });
	};
	return rig;
}

/** The real Electron app against the rig. `args` after the standard ones (a folder to open, say). */
export async function launch(rig, extraArgs = []) {
	const profile = fs.mkdtempSync(path.join(rig.tmp, 'profile-'));
	const app = await electron.launch({
		executablePath: path.join(desktopDir, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
		args: [desktopDir, `--user-data-dir=${profile}`, '--use-mock-keychain', ...extraArgs],
		env: { ...process.env, LLAMA_UI_URL: rig.UI, LLAMA_STORE_URL: rig.STORE, MARGIN_DATA_DIR: path.join(rig.tmp, 'app-data') }
	});
	const page = await app.firstWindow();
	const mainWin = (fn, ...args) => app.evaluate(({ BrowserWindow }, [src, a]) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith('http://127.0.0.1')); return new Function('w', 'a', src)(w, a); }, [fn, args]);
	await page.waitForURL(new RegExp(rig.UI.replace(/[.]/g, '\\.')), { timeout: 90000 });
	return {
		app,
		page,
		size: async (width, height = 900) => { await mainWin('w.setMinimumSize(300, 300); w.setContentSize(a[0], a[1]);', width, height); await page.waitForTimeout(500); },
		noOverflow: () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
	};
}

/**
 * The canned llama-server, in the browser: props, models, an empty-or-given tool list and the model, which answers each
 * request with `modelReply(requestNumber)` -> { text } or { call: {name, args} }. `toolServer(name, params, cwd)` runs a tool
 * for real on this machine and returns plain text (or { error }); every run is recorded in `runs`.
 */
export async function mockServer(page, { tools = [], modelReply, toolServer }) {
	const runs = [];
	let asked = 0;
	const data = [{ id: 'canned-model', object: 'model', owned_by: 'llamacpp', status: { value: 'loaded' } }];
	await page.route(/\/props(\?|$)/, (r) => r.fulfill({ json: { build_info: 'mock', model_path: 'none', role: 'router', ui_settings: {} } }));
	await page.route(/\/(v1\/)?models(\?|$)/, (r) => r.fulfill({ json: { data, object: 'list' } }));
	await page.route(/\/models\/(load|unload)$/, (r) => r.fulfill({ json: { success: true } }));
	await page.route(/\/models\/sse$/, (r) => r.abort());
	await page.route(/\/v1\/streams\/lookup$/, (r) => r.fulfill({ status: 404 }));
	await page.route(/\/tools(\?|$)/, async (r) => {
		const req = r.request();
		if (req.method() !== 'POST') return r.fulfill({ json: tools });
		const body = JSON.parse(req.postData() || '{}');
		const cwd = req.headers()['x-tool-cwd'];
		runs.push({ tool: body.tool, params: body.params, cwd });
		const out = await toolServer(body.tool, body.params, cwd);
		return r.fulfill({ json: typeof out === 'string' ? { plain_text: out } : out });
	});
	const chunk = (obj) => `data: ${JSON.stringify({ id: 'cmpl', object: 'chat.completion.chunk', model: 'canned-model', ...obj })}\n\n`;
	await page.route(/\/v1\/chat\/completions$/, async (r) => {
		const body = JSON.parse(r.request().postData() || '{}');
		if (body.n_predict === 0) return r.fulfill({ json: {} });
		asked++;
		const reply = modelReply(asked, body);
		const tail = chunk({ choices: [{ index: 0, delta: {}, finish_reason: reply.call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 }, timings: { prompt_n: 50, predicted_n: 10, prompt_ms: 5, predicted_ms: 5 } }) + 'data: [DONE]\n\n';
		const head = reply.call
			? chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: '', tool_calls: [{ index: 0, id: `call_${asked}`, type: 'function', function: { name: reply.call.name, arguments: JSON.stringify(reply.call.args) } }] }, finish_reason: null }] })
			: chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: reply.text }, finish_reason: null }] });
		await r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: head + tail });
	});
	return { runs, asked: () => asked };
}

export const READ_FILE_TOOL = {
	display_name: 'Read file', tool: 'read_file', type: 'server', permissions: { write: false }, uses_cwd: true,
	definition: { type: 'function', function: { name: 'read_file', description: 'Read a text file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }
};

/** Runs read_file on this machine like the real tool server: a relative path starts in the tool's cwd. */
export function realReadFile(tool, params, cwd) {
	if (tool !== 'read_file') return { error: `unknown tool ${tool}` };
	const file = path.resolve(cwd || '/', String(params.path));
	try { return fs.readFileSync(file, 'utf8'); } catch (e) { return { error: String(e.message) }; }
}
