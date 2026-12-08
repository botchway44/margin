// A THROWAWAY copy of the live stack for a spec: the real chat store and the real llama-server (router mode, no model, so
// the real tool server and the real chat page, but no answers) on spare ports, with their own data folder. Importing this
// file starts it and points the launcher at it:
//   import { UI, STORE, UI_RE, DATA } from './helpers/stack.mjs';
// UI / STORE are the page and store URLs, UI_RE matches the page's URL (for waitForURL), DATA is the throwaway data folder
// (what dataDir() answers inside the spec, because MARGIN_DATA_DIR is set). Everything is stopped when the spec ends.
// Needs the chat page built (ui/apps/chat/dist) and uv for the store. Never uses :8123 / :8124.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../../..');
const DIST = path.join(root, 'ui/apps/chat/dist');
const BAKED_STORE = 'http://127.0.0.1:8124'; // the address the page was built with; rewritten in a COPY of the page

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

function pageCopy(dest, storeUrl) {
	if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('stack: the chat page is not built (cd ui/apps/chat && npm run build)');
	fs.cpSync(DIST, dest, { recursive: true });
	const chunks = path.join(dest, '_app/immutable');

	for (const f of fs.readdirSync(chunks, { recursive: true })) {
		const p = path.join(chunks, f);

		if (!f.endsWith('.js') || !fs.statSync(p).isFile()) continue;
		const text = fs.readFileSync(p, 'utf8');

		if (text.includes(BAKED_STORE)) fs.writeFileSync(p, text.replaceAll(BAKED_STORE, storeUrl));
	}
}

export async function startStack({ storeArgs = [], tools = 'all' } = {}) {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-stack-'));
	const data = path.join(tmp, 'data');
	const uiPort = await freePort();
	const storePort = await freePort();
	const UI = `http://127.0.0.1:${uiPort}`;
	const STORE = `http://127.0.0.1:${storePort}`;
	const kids = [];

	fs.mkdirSync(data, { recursive: true });
	fs.mkdirSync(path.join(tmp, 'models'));
	pageCopy(path.join(tmp, 'dist'), STORE);
	const env = { ...process.env, MARGIN_DATA_DIR: data, LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE };

	kids.push(spawn('uv', ['run', '-q', 'chatstore', '--port', String(storePort), '--no-sandbox', '--traces-url', '', '--agent-url', UI, '--allow-origin', UI, '--allow-origin', `http://localhost:${uiPort}`, ...storeArgs], { cwd: path.join(root, 'store'), env, stdio: 'ignore' }));
	kids.push(spawn('llama-server', ['--models-dir', path.join(tmp, 'models'), '--path', path.join(tmp, 'dist'), '--port', String(uiPort), '--tools', tools], { env, stdio: 'ignore' }));
	for (const k of kids) k.unref(); // a spec that forgets process.exit still ends
	const stop = () => {
		for (const k of kids) if (k.exitCode === null) k.kill('SIGTERM');
		fs.rmSync(tmp, { recursive: true, force: true });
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
