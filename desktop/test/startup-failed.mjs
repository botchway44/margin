// C-90 step 6 review fix 3, in the real app: a start that fails must STAY on screen with a Try again button. Before, "The model server stopped" was
// overwritten by "Starting the model... Ns so far" for up to 15 minutes. Four cases the reviewer tried, plus Try again:
// (the real run.sh is copied with its Homebrew PATH line removed, so these hold on a Mac that has Homebrew's llama-server and uv)
//   1. a clone with no bundled runtime and no llama-server (the real run.sh says so)   2. run.sh exits 3 (a fake one); after the cause is gone, Try again opens the chat
//   3. a clone with a model and llama-server but no uv (the real run.sh)                4. a corrupt server.env with a model present
// Throwaway: ports 18741/18742, temp HOME and data folder. Never touches 8123/8124 or ~/.margin.
import { electron } from './helpers/launch.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { GGUF, MODEL_PORT, STORE_PORT, makeStack, killOwnPorts, portBusy, sleep } from './support/startup-rig.mjs';

const dir = path.resolve(import.meta.dirname, '..');
const results = [];
const check = (n, ok) => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', n));
const until = async (fn, ms = 40000) => { for (let t = 0; t < ms; t += 250) { if (await fn()) return true; await sleep(250); } return false; };
const title = (page) => page.locator('[data-testid="failed-title"]').textContent({ timeout: 500 }).catch(() => '');
const detail = (page) => page.locator('[data-testid="failed-detail"]').textContent({ timeout: 500 }).catch(() => '');

check('ports 18741/18742 are free before the test', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
const cases = [
	{ name: 'a clone with no llama-server and no bundled runtime', say: /llama-server not found/, setup: (t) => ({ MARGIN_RUNTIME: fs.mkdirSync(path.join(t, 'empty-runtime'), { recursive: true }) && path.join(t, 'empty-runtime') }) },
	{ name: 'run.sh exits 3', say: /boom from run\.sh/, fake: true, setup: () => ({}) },
	{ name: 'a clone with llama-server and a model but no uv', say: /uv not found/, setup: (t) => { const f = path.join(t, 'llama-server'); fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 }); return { LLAMA_SERVER: f }; } },
	{ name: 'a corrupt server.env (a refused model name, a bad line, a missing file name) with a model present', say: /uv not found|no model found/, setup: (t, data) => { fs.writeFileSync(path.join(data, 'server.env'), 'MODEL_FILE=../../gone.gguf\n=\nMODEL_FILE\n\u0000\u00ff garbage\nMODEL_FILE=gone.gguf\n'); const f = path.join(t, 'llama-server'); fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 }); return { LLAMA_SERVER: f }; } }
];

for (const c of cases) {
	const stack = makeStack({ loadSeconds: 2 });
	const tmp = stack.tmp;
	const data = path.join(tmp, 'data');
	let app;

	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.mkdirSync(path.join(tmp, 'home'), { recursive: true });
	fs.writeFileSync(path.join(data, 'models/mine.gguf'), GGUF);
	let runSh = {};

	if (!c.fake) { // the real run.sh, minus the line that adds Homebrew to PATH (this Mac may have llama-server and uv there; a clean one does not)
		const copy = path.join(tmp, 'run.sh');

		fs.writeFileSync(copy, fs.readFileSync(path.join(dir, '..', 'run.sh'), 'utf8').replace(/^export PATH=.*$/m, 'export PATH="$HOME/.local/bin:$PATH"'), { mode: 0o755 });
		fs.symlinkSync(path.join(dir, '..', 'store'), path.join(tmp, 'store')); // run.sh finds datadir.py beside itself
		runSh = { LLAMA_RUN_SH: copy };
	}

	if (c.fake) {
		const f = path.join(tmp, 'fail-run.sh');

		fs.writeFileSync(f, `#!/bin/bash\n[ -e ${JSON.stringify(path.join(tmp, 'FIXED'))} ] && exec bash ${JSON.stringify(stack.runSh)}\necho "boom from run.sh"\nexit 3\n`, { mode: 0o755 });
		runSh = { LLAMA_RUN_SH: f };
	}
	try {
		const extra = c.setup(tmp, data);

		app = await electron.launch({ args: [dir], env: { ...process.env, HOME: path.join(tmp, 'home'), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', PORT: String(MODEL_PORT), STORE_PORT: String(STORE_PORT), LLAMA_UI_URL: `http://127.0.0.1:${MODEL_PORT}`, LLAMA_STORE_URL: `http://127.0.0.1:${STORE_PORT}`, MARGIN_DATA_DIR: data, ...runSh, ...extra } });
		const page = await app.firstWindow();

		check(`${c.name}: the failure page shows "The model server stopped"`, await until(async () => (await title(page)) === 'The model server stopped', 30000));
		const said = await detail(page); check(`${c.name}: it says what run.sh said`, c.say.test(said) || (console.log('   detail was:', said), false));
		await sleep(6000); // the old bug: replaced by "Starting the model" within ~2 seconds
		check(`${c.name}: 6 seconds later it is still the failure (not "Starting the model")`, (await title(page)) === 'The model server stopped' && !(await page.locator('[data-testid="starting"]').isVisible()));
		const retry = page.locator('[data-testid="failed-try-again"]');
		const box = await retry.boundingBox();

		check(`${c.name}: a Try again button, at least 44px tall`, Boolean(box) && box.height >= 44);
		check(`${c.name}: it never went to first run or the chat`, !page.url().includes('/firstrun/') && !page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`));
		for (const width of [1440, 390]) {
			await page.setViewportSize({ width, height: 800 });
			check(`${c.name}: no horizontal overflow at ${width}`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
			if (process.env.SHOTS_DIR && c.fake) for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `start-failed-${scheme}-${width}.png`) }); }
		}
		if (c.fake) {
			fs.writeFileSync(path.join(tmp, 'FIXED'), 'x');
			await retry.click();
			check(`${c.name}: after the cause is gone, Try again opens the chat`, await until(async () => page.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`), 40000));
		}
	} catch (error) {
		check(`${c.name}: ${error.message}`, false);
	} finally {
		if (app) await app.close().catch(() => {});
		killOwnPorts();
		fs.rmSync(tmp, { recursive: true, force: true });
		await sleep(500);
	}
}
check('nothing left on 18741/18742', !portBusy(MODEL_PORT) && !portBusy(STORE_PORT));
process.exit(results.every(Boolean) ? 0 : 1);
