// A THROWAWAY copy of the live stack for a spec: the real chat store and the real llama-server (router mode, no model, so
// the real tool server and the real chat page, but no answers) on spare ports, with their own data folder. Importing this
// file starts it and points the launcher at it:
//   import { UI, STORE, UI_RE, DATA } from './helpers/stack.mjs';
// UI / STORE are the page and store URLs, UI_RE matches the page's URL (for waitForURL), DATA is the throwaway data folder
// (what dataDir() answers inside the spec, because MARGIN_DATA_DIR is set). Everything is stopped when the spec ends.
// MARGIN_STACK_MODELS_DIR=<folder with a .gguf> gives the router a real model (a spec that needs one, such as confine.mjs; the default folder is empty).
// Needs the chat page built (ui/apps/chat/dist) and uv for the store. Never uses :8123 / :8124.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pageCopy } from './page.mjs';

const root = path.resolve(import.meta.dirname, '../../..');

const freePort = () => new Promise((resolve, reject) => {
	const s = net.createServer();

	s.listen(0, '127.0.0.1', () => {
		const { port } = s.address();

		s.close(() => resolve(port));
	});
	s.on('error', reject);
});

const healthy = async (url) => {
	try {
		return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) })).ok;
	} catch {
		return false;
	}
};

const until = async (fn, ms, what) => {
	for (let t = 0; t < ms; t += 250) {
		if (await fn()) return;
		await new Promise((r) => setTimeout(r, 250));
	}
	throw new Error(`stack: ${what} did not start`);
};

// A loaded model for the page to pick, so a spec that SCRIPTS the model (page.route on /v1/chat/completions) can send a message:
// the router with no model lists none, and the page then refuses to send. Only the model lists are answered here; the tool
// server, the page and everything else pass straight through to the real llama-server.
const FAKE_CONTEXT = 32768;
const FAKE_MODEL = { id: 'scripted', object: 'model', owned_by: 'llamacpp', created: 0, in_cache: true, path: '/none/scripted.gguf', status: { value: 'loaded', args: [] } };

function withFakeModel(publicPort, realPort, router = false) {
	const server = http.createServer((req, res) => {
		const pathname = new URL(req.url, 'http://x').pathname;

		if (req.method === 'GET' && (pathname === '/v1/models' || pathname === '/models')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [FAKE_MODEL] }));
		if (req.method === 'GET' && pathname === '/props') {
			// the router reports no context window (n_ctx 0); a loaded model has one, and compaction is measured against it
			return http.get({ host: '127.0.0.1', port: realPort, path: req.url }, (r) => {
				let text = '';

				r.on('data', (d) => { text += d; });
				r.on('end', () => {
					const props = JSON.parse(text || '{}');

					props.default_generation_settings = { ...props.default_generation_settings, n_ctx: FAKE_CONTEXT };
					// the real app runs llama-server on one model (run.sh: -m), so /props says role "model" with a model_path; the router shape would keep Send off on a chat opened directly
					// (`router`: keep the router shape, for a spec that proves the page works against a router too, helpers/stack-router.mjs)
					if (!router) {
						props.role = 'model';
						props.model_path = FAKE_MODEL.path;
					}
					// the scripted model can see pictures (a spec that sends a marked-up picture needs it); the router with no model reports none
					props.modalities = { ...props.modalities, vision: true };
					res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(props));
				});
			}).on('error', () => res.writeHead(502).end());
		}
		const up = http.request({ host: '127.0.0.1', port: realPort, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });

		up.on('error', () => res.writeHead(502).end());
		req.pipe(up);
	});

	return new Promise((resolve) => server.listen(publicPort, '127.0.0.1', () => resolve(server)));
}

// What run.sh serves for TOOLS=all on this Mac: never the host shell (the app runs that through the store's fence). A newer llama-server's own
// `--tools all` also serves exec_shell_command, which the app treats as an unfenced shell (a card before every command), so a spec must not ask for it.
const SERVED_TOOLS = { all: 'read_file,file_glob_search,grep_search,get_info,write_file,edit_file' };

export async function startStack({ storeArgs = [], tools = 'all', fakeModel = Boolean(process.env.MARGIN_STACK_FAKE_MODEL), sandbox = Boolean(process.env.MARGIN_STACK_SANDBOX), router = Boolean(process.env.MARGIN_STACK_ROUTER) } = {}) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-stack-'));
	const data = path.join(tmp, 'data');
	const uiPort = await freePort();
	const modelPort = fakeModel ? await freePort() : uiPort; // the real llama-server listens here; with a fake model a small front door takes uiPort
	const storePort = await freePort();
	const UI = `http://127.0.0.1:${uiPort}`;
	const STORE = `http://127.0.0.1:${storePort}`;
	const kids = [];

	fs.mkdirSync(data, { recursive: true });
	fs.mkdirSync(path.join(tmp, 'models'));
	fs.mkdirSync(path.join(tmp, 'home')); // the store's own throwaway HOME: model folders on this machine (~/.lmstudio/models, ...) must not change a spec
	pageCopy(path.join(tmp, 'dist'), STORE);
	const env = { ...process.env, MARGIN_DATA_DIR: data, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE };

	// like run.sh, the store's own output goes to <data>/logs/store.log (the side panel's Logs tab tails that file)
	fs.mkdirSync(path.join(data, 'logs'), { recursive: true });
	const storeLog = fs.openSync(path.join(data, 'logs', 'store.log'), 'a');

	kids.push(spawn('uv', ['run', '-q', 'chatstore', '--port', String(storePort), ...(sandbox ? [] : ['--no-sandbox']), '--traces-url', '', '--agent-url', UI, '--allow-origin', UI, '--allow-origin', `http://localhost:${uiPort}`, ...storeArgs, ...(process.env.MARGIN_STACK_STORE_ARGS ? JSON.parse(process.env.MARGIN_STACK_STORE_ARGS) : [])], { cwd: path.join(root, 'store'), env: { ...env, HOME: path.join(tmp, 'home'), UV_CACHE_DIR: process.env.UV_CACHE_DIR ?? path.join(os.homedir(), '.cache/uv') }, stdio: ['ignore', storeLog, storeLog] }));
	kids.push(spawn('llama-server', ['--models-dir', process.env.MARGIN_STACK_MODELS_DIR ?? path.join(tmp, 'models'), '--path', path.join(tmp, 'dist'), '--port', String(modelPort), '--tools', SERVED_TOOLS[tools] ?? tools], { env, stdio: 'ignore' }));
	let front = null;

	if (fakeModel) {
		await until(() => healthy(`http://127.0.0.1:${modelPort}`), 60000, 'the chat page server');
		front = await withFakeModel(uiPort, modelPort, router);
	}
	for (const k of kids) k.unref(); // a spec that forgets process.exit still ends
	const stop = () => {
		front?.close();
		for (const k of kids) if (k.exitCode === null) k.kill('SIGTERM'); // by PID (uv forwards it to the store)
		try {
			fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
		} catch { /* a process of the stack still held a file: the folder is in the system temp dir and is cleared later */ }
	};

	process.on('exit', stop);
	for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stop(); process.exit(130); });
	try {
		await until(() => healthy(STORE), 60000, 'the chat store');
		await until(() => healthy(UI), 60000, 'the chat page server');
	} catch (e) {
		stop();
		throw e;
	}

	return { UI, STORE, DATA: data, UI_RE: new RegExp(`127\\.0\\.0\\.1:${uiPort}`), stop, tmp };
}

const stack = await startStack();

// the launcher reads these (process.env is spread into the app's environment)
process.env.MARGIN_DATA_DIR = stack.DATA;
process.env.LLAMA_UI_URL = stack.UI;
process.env.LLAMA_STORE_URL = stack.STORE;

export const { UI, STORE, DATA, UI_RE } = stack;
export const stopStack = stack.stop;
