// A real chat store process (python, on a spare port, a temp data folder) that downloads from a fake Hugging Face, plus the first-run driver pointed at it.
// Never touches ports 8123/8124 or the real data folder. Used by firstrun-driver.test.js.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { startFakeHF } from './fake-hf.mjs';
import { startFakeLlama } from './fake-llama.mjs';

const require = createRequire(import.meta.url);
const { createFirstRun } = require('../../firstrun/driver');
const SRC = path.resolve(import.meta.dirname, '../../../store/src');
const ORIGIN = 'http://app.local';
const GB = 1024 ** 3;
export const MIB = 1 << 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

const row = (id, role, tier, name, blob) => ({ id, label: id, role, tier, repo: 't/r', license: 'Apache-2.0', context: 8192, files: [{ name, bytes: blob.length, sha256: sha(blob) }] });

export async function makeRig({ chatMiB = 6, summaryMiB = 2, pace = 4 } = {}) {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firstrun-rig-')));
	const data = path.join(tmp, 'data');
	const files = { 'chat.gguf': crypto.randomBytes(chatMiB * MIB), 'helper.gguf': crypto.randomBytes(summaryMiB * MIB) };
	const hf = await startFakeHF({ files, pace });
	// the ids are the real catalog's (the machine suggests 'medium' + 'summary' on a 24 GB Mac); the files are small fakes
	fs.writeFileSync(path.join(tmp, 'catalog.json'), JSON.stringify({ entries: [row('medium', 'chat', 'medium', 'chat.gguf', files['chat.gguf']), row('small', 'chat', 'small', 'chat.gguf', files['chat.gguf']), row('summary', 'summary', 'summary', 'helper.gguf', files['helper.gguf'])] }));
	fs.mkdirSync(data); fs.mkdirSync(path.join(tmp, 'home'));
	const port = await freePort();
	const storeUrl = `http://127.0.0.1:${port}`;
	let proc = null;
	let llama = null;
	const drivers = [];
	const rig = { tmp, data, hf, files, storeUrl, logs: [], llamaStarts: 0, loadMs: 3000, neverLoads: false, modelStarts: 0, modelRestarts: 0 };

	/** The page token the store gave (what the first-run page must never see). */
	rig.token = async () => (await (await fetch(`${storeUrl}/api/ui-token`, { headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' } })).json()).token;

	rig.startStore = async () => {
		if (proc) return; // already running (the app's keeper only starts one that is down)
		const env = { ...process.env, HOME: path.join(tmp, 'home'), MARGIN_DATA_DIR: data, MARGIN_TEST: '1', MARGIN_CATALOG_FILE: path.join(tmp, 'catalog.json'), MARGIN_DOWNLOAD_BASE: hf.base, PYTHONPATH: SRC, PYTHONDONTWRITEBYTECODE: '1', MARGIN_NO_NOTIFY: '1' };
		const out = fs.openSync(path.join(tmp, 'store.out'), 'a');

		proc = spawn('python3', ['-s', '-c', 'from chatstore.server import main; main()', '--port', String(port), '--db', path.join(data, 'chats.db'), '--allow-origin', ORIGIN, '--no-sandbox', '--no-schedule', '--traces-url', ''], { env, stdio: ['ignore', out, out], cwd: tmp });
		for (let i = 0; i < 100; i++) {
			try {
				const r = await fetch(`${storeUrl}/api/ui-token`, { headers: { Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin' } });

				if (r.ok) return;
			} catch { /* not yet */ }
			await sleep(100);
		}
		throw new Error(`the store did not start:\n${fs.readFileSync(path.join(tmp, 'store.out'), 'utf8').slice(-1500)}`);
	};
	rig.killStore = async () => {
		if (!proc) return;
		const p = proc;

		proc = null;
		p.kill('SIGKILL'); // no goodbye: what a crash or a power cut leaves behind
		await new Promise((r) => p.once('exit', r));
	};
	rig.driver = (over = {}) => {
		const d = createFirstRun({
			storeUrl, uiUrl: ORIGIN, log: (l) => rig.logs.push(l), modelTimeoutMs: 4000,
			probe: () => ({ ramBytes: 24 * GB, freeDiskBytes: 212 * GB, arch: 'arm64', chip: 'Apple M2' }),
			startStore: async () => {},
			startModel: async () => { rig.modelStarts++; llama ??= await startFakeLlama({ loadMs: rig.loadMs, never: rig.neverLoads }); },
			// the app's restart: the model it started before is stopped and a new one is started (a still-loading old one must not stay)
			restartModel: async () => { rig.modelRestarts++; await rig.stopLlama(); llama = await startFakeLlama({ loadMs: rig.loadMs, never: rig.neverLoads }); },
			modelHealth: async () => { if (!llama) return 'down'; try { return (await fetch(`${llama.url}/health`)).ok ? 'up' : 'alive'; } catch { return 'down'; } },
			...over
		});

		drivers.push(d);

		return d;
	};
	/** Look again every 100 ms until the screen test passes (or fail with the last screen). */
	rig.until = async (d, test, seconds = 30) => {
		const end = Date.now() + seconds * 1000;
		let s;

		while (Date.now() < end) {
			await d.tick();
			s = await d.state();
			if (test(s)) return s;
			await sleep(100);
		}
		throw new Error(`gave up waiting; last screen: ${JSON.stringify(s)}\nlogs: ${rig.logs.slice(-6).join(' | ')}`);
	};
	rig.stopLlama = async () => { if (llama) { await llama.close(); llama = null; } };
	rig.stop = async () => {
		await rig.killStore();
		await rig.stopLlama();
		await hf.close();
		fs.rmSync(tmp, { recursive: true, force: true });
	};

	return rig;
}
