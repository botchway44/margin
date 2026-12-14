// A throwaway Margin for the "no usable model" specs (C-333): a REAL chat store (python, on a spare port, a temp data folder), a fake model server that
// serves a COPY of the built chat page, a fake run.sh the app starts them with, and a fake Hugging Face with tiny files. The app is the real Electron app.
// Ports 18861 (store) and 18862 (model) are this work's own. Nothing here touches 8123/8124, ~/.margin or a real model.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageFor } from '../helpers/page.mjs';
import { startFakeHF } from './fake-hf.mjs';

export const STORE_PORT = 18861;
export const MODEL_PORT = 18862;
export const STORE = `http://127.0.0.1:${STORE_PORT}`;
export const UI = `http://127.0.0.1:${MODEL_PORT}`;
export const GB = 1024 ** 3;
export const GGUF = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64)]);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const wait = async (fn, ms = 30000) => { for (let t = 0; t < ms; t += 250) { const v = await fn(); if (v) return v; await sleep(250); } return null; };

const SRC = path.resolve(import.meta.dirname, '../../../store/src');
const SERVER = path.join(import.meta.dirname, 'chat-model-server.mjs');
const MIB = 1 << 20;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const row = (id, role, tier, name, blob) => ({ id, label: id, role, tier, repo: 't/r', license: 'Apache-2.0', context: 8192, files: [{ name, bytes: blob.length, sha256: sha(blob) }] });
const pidsOn = (port) => { try { return execFileSync('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']).toString().split('\n').filter(Boolean).map(Number); } catch { return []; } };

export const portsFree = () => !pidsOn(STORE_PORT).length && !pidsOn(MODEL_PORT).length;

/** What kills this work's own ports (by pid from lsof, never by process name). */
export function killPorts() {
	for (const port of [STORE_PORT, MODEL_PORT]) for (const pid of pidsOn(port)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

/**
 * makeWorld({ modelFile, exitCode }) -> { tmp, data, home, env(over), startStore, startModel, killModel, killStore, seedChat, runShLog, close }
 *  modelFile   a (fake) model file is in models/ (a Mac that has a model); false = a Mac with none
 *  runSh       what the fake run.sh does with NO "ONLY": 'exit' (it ends with code 3: the model server stopped), 'hang' (it stays up and never answers: the model did not start)
 *              or 'serve' (it starts the store and the model, like the real run.sh)
 */
export async function makeWorld({ modelFile = false, runSh = 'exit' } = {}) {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'models-world-')));
	const data = path.join(tmp, 'data');
	const home = path.join(tmp, 'home');
	const chat = Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(3 * MIB)]); // a real model starts with these four bytes; run.sh and the store both check them
	const helper = Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(1 * MIB)]);
	const hf = await startFakeHF({ files: { 'chat.gguf': chat, 'helper.gguf': helper }, pace: 2 });
	const dist = pageFor(STORE);
	const catalog = path.join(tmp, 'catalog.json');
	const kids = [];

	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.mkdirSync(home, { recursive: true });
	// the ids are the real catalog's (a 24 GB Mac is suggested 'medium' + 'summary'); the files are tiny fakes
	fs.writeFileSync(catalog, JSON.stringify({ entries: [row('medium', 'chat', 'medium', 'chat.gguf', chat), row('small', 'chat', 'small', 'chat.gguf', chat), row('summary', 'summary', 'summary', 'helper.gguf', helper)] }));
	if (modelFile) fs.writeFileSync(path.join(data, 'models', 'mine.gguf'), GGUF);

	const storeEnv = { ...process.env, HOME: home, MARGIN_DATA_DIR: data, MARGIN_TEST: '1', MARGIN_CATALOG_FILE: catalog, MARGIN_DOWNLOAD_BASE: hf.base, PYTHONPATH: SRC, PYTHONDONTWRITEBYTECODE: '1', MARGIN_NO_NOTIFY: '1' };
	const PY = execFileSync('which', ['python3'], { encoding: 'utf8' }).trim(); // absolute: the app's PATH is only /usr/bin:/bin
	const storeCmd = `${PY} -s -c 'from chatstore.server import main; main()' --port ${STORE_PORT} --db ${JSON.stringify(path.join(data, 'chats.db'))} --allow-origin ${UI} --agent-url ${UI} --no-sandbox --no-schedule --traces-url ''`;
	const log = path.join(tmp, 'run-sh.log');
	const runShFile = path.join(tmp, 'run.sh');

	fs.writeFileSync(runShFile, `#!/bin/bash
echo "ONLY=$ONLY" >> ${JSON.stringify(log)}
case "$ONLY" in
  store) cd ${JSON.stringify(tmp)}; export PYTHONPATH=${JSON.stringify(SRC)} PYTHONDONTWRITEBYTECODE=1 MARGIN_TEST=1 MARGIN_CATALOG_FILE=${JSON.stringify(catalog)} MARGIN_DOWNLOAD_BASE=${JSON.stringify(hf.base)} MARGIN_NO_NOTIFY=1; exec ${storeCmd} ;;
  model) [ -e ${JSON.stringify(path.join(tmp, 'model-blocked'))} ] && { echo "no model found"; exit 1; }; exec ${JSON.stringify(process.execPath)} ${JSON.stringify(SERVER)} ${MODEL_PORT} ${JSON.stringify(dist)} ;;
  *) ${runSh === 'exit' ? 'echo "model server: could not load the model"; exit 3' : runSh === 'serve' ? `ONLY=store ${JSON.stringify(runShFile)} & ONLY=model ${JSON.stringify(runShFile)} & wait` : 'sleep 600'} ;;
esac
`, { mode: 0o755 });

	const world = {
		tmp, data, home, hf, dist, runShFile, runShLog: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
		/** The environment for the app: its own ports, data folder and fake run.sh; MARGIN_PROBE says this Mac has 24 GB. */
		env: (over = {}) => ({ ...process.env, HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LLAMA_UI_URL: UI, LLAMA_STORE_URL: STORE, LLAMA_RUN_SH: runShFile, MARGIN_DATA_DIR: data, MARGIN_TEST: '1', MARGIN_STALE_ANSWER: 'later', MARGIN_PROBE: JSON.stringify({ ramBytes: 24 * GB, freeDiskBytes: 212 * GB, arch: 'arm64', chip: 'Apple M2' }), ...over }),
		async startStore() {
			if (pidsOn(STORE_PORT).length) return;
			const out = fs.openSync(path.join(tmp, 'store.out'), 'a');
			const child = spawn('bash', ['-c', `cd ${JSON.stringify(tmp)} && exec ${storeCmd}`], { env: storeEnv, stdio: ['ignore', out, out] });

			kids.push(child);
			if (!(await wait(async () => fetch(`${STORE}/health`).then((r) => r.ok).catch(() => false), 20000))) throw new Error(`the store did not start:\n${fs.readFileSync(path.join(tmp, 'store.out'), 'utf8').slice(-1200)}`);
		},
		async startModel() {
			if (pidsOn(MODEL_PORT).length) return;
			kids.push(spawn(process.execPath, [SERVER, String(MODEL_PORT), dist], { stdio: 'ignore' }));
			if (!(await wait(async () => fetch(`${UI}/health`).then((r) => r.ok).catch(() => false), 10000))) throw new Error('the fake model server did not start');
		},
		/** While blocked, the fake run.sh cannot start the model (what the real one does with no model file, or one that will not load): ONLY=model exits at once. */
		blockModel(blocked = true) { const flag = path.join(tmp, 'model-blocked'); if (blocked) fs.writeFileSync(flag, ''); else fs.rmSync(flag, { force: true }); },
		killModel() { for (const pid of pidsOn(MODEL_PORT)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } },
		killStore() { for (const pid of pidsOn(STORE_PORT)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } },
		/** One real chat in the store (so the chat route draws its chat form). */
		async seedChat() {
			const id = crypto.randomUUID();
			const root = { id: crypto.randomUUID(), convId: id, role: 'system', type: 'root', content: '', parent: null, children: [], timestamp: Date.now() - 3000 };
			const ask = { id: crypto.randomUUID(), convId: id, role: 'user', type: 'text', content: 'Hello', extra: [], parent: root.id, children: [], timestamp: Date.now() - 2000 };
			const reply = { id: crypto.randomUUID(), convId: id, role: 'assistant', type: 'text', content: 'Hi there.', extra: [], parent: ask.id, children: [], timestamp: Date.now() - 1000, model: 'fake' };

			root.children.push(ask.id);
			ask.children.push(reply.id);
			const post = (p, body) => fetch(`${STORE}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

			await post('/api/conversations/put', { docs: [{ id, name: 'zz-no-model', lastModified: Date.now(), currNode: reply.id }] });
			await post('/api/messages/put', { docs: [root, ask, reply] });

			return id;
		},
		close() {
			killPorts();
			for (const k of kids) { try { k.kill('SIGKILL'); } catch { /* gone */ } }
			hf.close();
			fs.rmSync(tmp, { recursive: true, force: true });
		}
	};

	return world;
}
