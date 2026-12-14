// A real chat store process (python, spare port, temp data folder) plus the app's control panel (desktop/services/controller.js) pointed at a FAKE llama-server,
// for the model-switch tests. Nothing of the owner's is touched: a throwaway HOME and data folder, spare ports (never 8123/8124), fake model files.
//
//   const rig = await makeSwitchRig({ models: [...] }); rig.controller.run('switch-model', { id }); rig.starts() -> what the fake server was started with.
// Each model is { id, label, file, source?, verified?, drafter?, size? }. `file` names its behaviour (see support/fake-llama/llama-server). The first one is installed
// as the model the app is using: server.env names it and it is started through the controller before the test begins.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createServicesController } = require('../../services/controller');
const SRC = path.resolve(import.meta.dirname, '../../../store/src');
const FAKE_BIN = path.resolve(import.meta.dirname, 'fake-llama');
const FAKE_RUN = path.resolve(import.meta.dirname, 'fake-run.sh');
export const PAIR = 'pairing-token-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const MANIFEST = `
import json, sys
from pathlib import Path
from chatstore.models_installed import Manifest, make_entry, part
data = Path(sys.argv[1])
manifest = Manifest(data, data / 'server.env')
for s in json.loads(sys.argv[2]):
    entry = make_entry(s['id'], s['label'], s['source'], data / 'models', s['files'], part(data / 'models', s['drafter'], 'd' * 64 if s['verified'] else None) if s.get('drafter') else None, None, s['verified'])
    if s.get('size'):
        entry['bytes'] = s['size']
    manifest.upsert(entry)
`;

/** Fake model files (and a models.json shaped like the real one) in `data`; the first model is the one server.env names. Used by the rig and by the real-Electron spec. */
export function seedModels(data, models) {
	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	for (const m of models) {
		for (const name of [m.file, m.drafter].filter(Boolean)) fs.writeFileSync(path.join(data, 'models', name), `GGUF-fake-${name}`);
	}
	fs.writeFileSync(path.join(data, 'server.env'), `CONTEXT=65536\r\nSOMETHING_ELSE=kept\nMODEL_FILE=${models[0].file}\n${models[0].drafter ? `MTP_FILE=${models[0].drafter}\n` : ''}`);
	execFileSync('python3', ['-s', '-c', MANIFEST, data, JSON.stringify(models.map((m) => ({ source: 'catalog', verified: true, ...m, files: [m.file] })))], { env: { ...process.env, PYTHONPATH: SRC, PYTHONDONTWRITEBYTECODE: '1' } });
}

export async function makeSwitchRig({ models, controllerOptions = {} }) {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'switch-rig-')));
	const data = path.join(tmp, 'data');
	const logs = path.join(data, 'logs');
	const [modelPort, storePort] = [await freePort(), await freePort()];
	const uiUrl = `http://127.0.0.1:${modelPort}`;
	const storeUrl = `http://127.0.0.1:${storePort}`;
	const savedEnv = {};
	const screen = [];
	const events = [];
	let proc = null;

	fs.mkdirSync(path.join(tmp, 'home'));
	seedModels(data, models);

	for (const [k, v] of Object.entries({ FAKE_DATA: data, FAKE_PORT: String(modelPort), FAKE_BIN, FAKE_LOGDIR: logs, MARGIN_DATA_DIR: data })) { savedEnv[k] = process.env[k]; process.env[k] = v; }

	const rig = { tmp, data, logs, uiUrl, storeUrl, screen, events, models };

	rig.startStore = async () => {
		if (proc) return;
		const env = { ...process.env, HOME: path.join(tmp, 'home'), MARGIN_TEST: '1', PYTHONPATH: SRC, PYTHONDONTWRITEBYTECODE: '1', MARGIN_NO_NOTIFY: '1' };
		const out = fs.openSync(path.join(tmp, 'store.out'), 'a');

		proc = spawn('python3', ['-s', '-c', 'from chatstore.server import main; main()', '--port', String(storePort), '--db', path.join(data, 'chats.db'), '--allow-origin', uiUrl, '--agent-url', uiUrl, '--no-sandbox', '--no-schedule', '--traces-url', ''], { env, stdio: ['ignore', out, out], cwd: tmp });
		fs.closeSync(out);
		for (let i = 0; i < 150; i++) {
			try {
				if ((await fetch(`${storeUrl}/api/ui-token`, { headers: { Origin: uiUrl, 'Sec-Fetch-Site': 'same-origin' } })).ok) break;
			} catch { /* not yet */ }
			await sleep(100);
		}
		await fetch(`${storeUrl}/api/bridge/hello`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: PAIR }) }); // the app's pairing, as the signed-in bridge does at start
	};
	rig.killStore = async () => {
		if (!proc) return;
		const p = proc;

		proc = null;
		p.kill('SIGKILL');
		await new Promise((r) => p.once('exit', r));
	};
	rig.makeController = (over = {}) => createServicesController({
		runSh: FAKE_RUN, logDir: logs, uiUrl, storeUrl, configFile: path.join(data, 'server.env'), docker: '/nonexistent',
		bridgeToken: () => PAIR,
		modelSwitchScreen: { begin: (label) => screen.push(['begin', label]), progress: (title, detail) => screen.push(['progress', title, detail]), done: () => screen.push(['done']), failed: (title, detail, options) => screen.push(['failed', title, detail, options]) },
		modelSwitchTimes: { readyTimeoutMs: 20000, downGraceMs: 6000, pollMs: 120 },
		...controllerOptions, ...over
	});
	rig.controller = rig.makeController();
	rig.starts = () => (fs.existsSync(path.join(data, 'starts.jsonl')) ? fs.readFileSync(path.join(data, 'starts.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
	rig.env = () => fs.readFileSync(path.join(data, 'server.env'), 'utf8');
	rig.envBytes = () => fs.readFileSync(path.join(data, 'server.env'));
	rig.record = () => (fs.existsSync(path.join(data, 'switch.json')) ? JSON.parse(fs.readFileSync(path.join(data, 'switch.json'), 'utf8')) : null);
	rig.active = () => JSON.parse(fs.readFileSync(path.join(data, 'active-model.json'), 'utf8')).model.split('/').pop();
	rig.health = async () => { try { return (await fetch(`${uiUrl}/health`)).status; } catch { return 0; } };
	rig.waitHealthy = async (seconds = 20) => { for (let i = 0; i < seconds * 10; i++) { if ((await rig.health()) === 200) return; await sleep(100); } throw new Error('the fake model never answered'); };
	/** The store, with both tokens (what the app sends) or only the page's. */
	rig.store = async (method, route, body, { paired = true } = {}) => {
		const token = (await (await fetch(`${storeUrl}/api/ui-token`, { headers: { Origin: uiUrl, 'Sec-Fetch-Site': 'same-origin' } })).json()).token;
		const response = await fetch(`${storeUrl}${route}`, { method, headers: { 'content-type': 'application/json', 'x-margin-ui': token, ...(paired ? { 'x-bridge-token': PAIR } : {}) }, body: body ? JSON.stringify(body) : undefined });

		return { status: response.status, data: await response.json() };
	};
	/** Start the first model the way the app does (the control panel's own start), and wait for it. */
	rig.startFirst = async () => { await rig.controller.startPart('model', true); await rig.waitHealthy(); };
	rig.stop = async () => {
		await rig.killStore();
		rig.controller.dispose();
		for (const pid of rig.starts().map((s) => s.pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
		for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
		fs.rmSync(tmp, { recursive: true, force: true });
	};
	await rig.startStore();

	return rig;
}
