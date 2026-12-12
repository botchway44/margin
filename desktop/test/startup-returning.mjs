// C-90 step 6, in the real app: a person who already has a model goes straight to "Starting the model" (the starting page, with real seconds),
// never to first run, and the chat opens when llama-server stops answering 503 and answers 200. Two homes: a model in the data folder, and the
// legacy Qwen4 shards under LM Studio's folder (an install from before first run). Throwaway: ports 18741/18742, temp HOME and data folder.
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { GGUF, MODEL_PORT, STORE_PORT, makeStack, killOwnPorts, portBusy, sleep } from './support/startup-rig.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };

const homes = {
	'a model in the data folder': (home, data) => path.join(data, 'models', 'mine.gguf'),
	'the legacy Qwen4 shards under LM Studio': (home) => path.join(home, '.lmstudio/models/ggml-org/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf')
};

check('ports 18741/18742 are free before the test', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
for (const [name, where] of Object.entries(homes)) {
	const { tmp, runSh } = makeStack({ loadSeconds: 6 });
	const home = path.join(tmp, 'home');
	const data = path.join(tmp, 'data');
	const file = where(home, data);

	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, GGUF);
	let app;

	try {
		app = await electron.launch({ args: [dir], env: { ...process.env, HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LLAMA_UI_URL: `http://127.0.0.1:${MODEL_PORT}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE_PORT}`, LLAMA_RUN_SH: runSh, MARGIN_DATA_DIR: data } });
		const page = await app.firstWindow();
		const seen = [];
		const urls = [];

		page.on('framenavigated', (f) => { if (f === page.mainFrame()) urls.push(f.url()); });
		if (process.env.SHOTS_DIR && name.startsWith('a model')) { await until(async () => (await page.locator('[data-testid="starting-title"]').count()) > 0, 20000); for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); for (const w of [1440, 390]) { await page.setViewportSize({ width: w, height: 800 }); await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `starting-${scheme}-${w}.png`) }); } } }
		await until(async () => { const t = await page.locator('[data-testid="starting-title"]').textContent({ timeout: 500 }).catch(() => null); if (t && !seen.includes(t)) seen.push(t); return page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`); }, 60000);
		check(`${name}: the first thing shown is "Starting the model"`, seen[0] === 'Starting the model');
		check(`${name}: it never goes to first run`, urls.every((u) => !u.includes('/firstrun/firstrun.html')));
		check(`${name}: it used the new starting page (its own test id), never the old loading page`, seen.length > 0 && urls.every((u) => !u.includes('loading.html')));
		check(`${name}: the chat opens once the model answers 200 (it said 503 while loading)`, page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`));
		check(`${name}: the old setup page was never shown`, urls.every((u) => !u.startsWith('data:')));
	} catch (error) {
		check(`${name}: ${error.message}`, false);
	} finally {
		if (app) await app.close().catch(() => {});
		killOwnPorts();
		fs.rmSync(tmp, { recursive: true, force: true });
		await sleep(500);
	}
}
check('nothing left on 18741/18742', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
process.exit(results.every(Boolean) ? 0 : 1);
