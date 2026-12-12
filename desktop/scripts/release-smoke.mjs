// Starts the PACKAGED Margin.app on throwaway data and checks it works the way a first-time person meets it. Never touches your own data,
// ports 8123/8124 or profile (own ports 18741/18742, a new HOME, a new user-data folder).
//   node scripts/release-smoke.mjs <path to Margin.app> [--skip-runtime]
// --skip-runtime is for a developer build made with stage-release.sh --no-runtime (no Python or llama-server inside): the signature checks are
// printed as SKIP and the store needs python3 and uv on this Mac. The release script never passes it.
// 0. Opened outside Applications, the app says "Move Margin to Applications first." (nothing is clicked).
// 1. Every Mach-O file under Contents/Resources/margin/runtime has a valid signature (an arm64 program with none is killed by the kernel).
// 2. With no model under the temporary HOME the app opens first run and shows screen A, "Margin will set up a model for you" (the store started
//    by the app's own bundled Python; nothing is downloaded). MARGIN_TEST=1 fixes the Mac's readings and says the app is in Applications.
// 4. After the app has run and quit, no __pycache__ exists under runtime/ and `codesign --verify --deep --strict` on the app still passes (C-313).
// 3. With a model file and a fake llama-server answering on the model's port, the app opens the chat.
import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pycacheDirs, appVerifies } from './bundle-clean.mjs';
import { identityProblems } from './bundle-identity.mjs';
import { smokeEnv, MODEL_PORT, STORE_PORT } from './smoke-env.mjs';

const app = process.argv[2];
const skipRuntime = process.argv.includes('--skip-runtime');
const bin = app && path.join(app, 'Contents/MacOS/Margin');
if (!bin || !fs.existsSync(bin)) {
	console.error(`usage: release-smoke.mjs <Margin.app> (no ${bin})`);
	process.exit(2);
}
const runtime = path.join(app, 'Contents/Resources/margin/runtime');
const up = (port) => fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { for (let t = 0; t < ms; t += 300) { if (await fn()) return true; await sleep(300); } return false; };
let failed = false;
const check = (name, ok) => { console.log(ok ? 'ok  ' : 'FAIL', name); failed ||= !ok; };
const idProblems = identityProblems(app, 'app.margin.desktop'); // C-314: notifications are attributed by bundle id and icon (read-only)
check(`the app carries Margin's bundle id and icon${idProblems.length ? ` (${idProblems.join('; ')})` : ''}`, idProblems.length === 0);

/** Every regular file under `dir` that is a Mach-O (what `file` says), with its path relative to dir. */
function machOFiles(dir) {
	const out = [];
	const walk = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const full = path.join(d, e.name);

			if (e.isDirectory()) walk(full);
			else if (e.isFile() && /Mach-O/.test(spawnSync('file', ['-b', full]).stdout.toString())) out.push(full);
		}
	};

	walk(dir);

	return out;
}

if (skipRuntime) {
	console.log('SKIP the runtime signature checks (--skip-runtime: a build without the bundled programs)');
} else {
	check('the runtime folder is in the app', fs.existsSync(runtime));
	const files = fs.existsSync(runtime) ? machOFiles(runtime) : [];
	const unsigned = files.filter((f) => spawnSync('codesign', ['--verify', '--strict', f]).status !== 0);

	check(`the runtime has Mach-O files to check (found ${files.length})`, files.length >= 2);
	check(`every Mach-O under runtime/ has a valid signature (${files.length - unsigned.length} of ${files.length}${unsigned.length ? `; not valid: ${unsigned.map((f) => path.relative(runtime, f)).slice(0, 5).join(', ')}` : ''})`, files.length >= 2 && unsigned.length === 0);
	check('the runtime programs are in the app: python3 and llama-server', fs.existsSync(path.join(runtime, 'python/bin/python3')) && fs.existsSync(path.join(runtime, 'llama/llama-server')));
}

check('spare ports are free before launch', !(await up(MODEL_PORT)) && !(await up(STORE_PORT)));

async function launch(extra) {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-smoke-home-'));
	const data = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-smoke-data-'));
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'margin-smoke-profile-'));
	const env = { ...smokeEnv({ home, data, skipRuntime }), ...extra(home, data) };

	for (const k of Object.keys(env)) if (env[k] === null) delete env[k]; // an override of null removes the variable
	const electronApp = await electron.launch({ executablePath: bin, args: [`--user-data-dir=${profile}`, '--use-mock-keychain'], env, timeout: 60000 });

	return { electronApp, dirs: [home, data, profile], data };
}
const stopStore = () => { // the store the app started is its own process and outlives the app: stop whatever listens on OUR port
	const pids = spawnSync('lsof', ['-nP', '-t', `-iTCP:${STORE_PORT}`, '-sTCP:LISTEN']).stdout.toString().split('\n').filter(Boolean);

	for (const pid of pids) try { process.kill(Number(pid), 'SIGTERM'); } catch { /* gone */ }
};

// ---- 0. opened from the build folder, not Applications: "Move Margin to Applications first" (nothing is clicked) ----
let run = await launch(() => ({ MARGIN_IN_APPLICATIONS: null }));
try {
	const win = await run.electronApp.firstWindow();
	const reached = await until(async () => (await win.locator('[data-testid="firstrun-title"]').textContent({ timeout: 500 }).catch(() => '')) === 'Move Margin to Applications first.', 60000);

	check('outside Applications the first thing shown is "Move Margin to Applications first."', reached);
	check('and no blocked-helper page came first', !(await win.locator('[data-testid="helper-blocked"]').isVisible().catch(() => false)));
} catch (error) {
	check(`move to Applications: ${error.message}`, false);
} finally {
	await run.electronApp.close().catch(() => {});
	stopStore();
	await sleep(1000);
	for (const d of run.dirs) fs.rmSync(d, { recursive: true, force: true });
}

// ---- 1. no model: first run, screen A ----
run = await launch(() => ({}));
try {
	const win = await run.electronApp.firstWindow();
	const packaged = await run.electronApp.evaluate(({ app: a }) => a.isPackaged);

	check('it is the packaged app', packaged === true);
	check(`app name is Margin (got "${await run.electronApp.evaluate(({ app: a }) => a.getName())}")`, (await run.electronApp.evaluate(({ app: a }) => a.getName())) === 'Margin');
	check('no model under the temp HOME: the first-run page opens (not a setup page)', await until(async () => win.url().endsWith('/firstrun/firstrun.html'), 30000));
	const reached = await until(async () => (await win.locator('[data-testid="firstrun-title"]').textContent({ timeout: 500 }).catch(() => '')) === 'Margin will set up a model for you', 90000);

	check('screen A shows "Margin will set up a model for you" (the store started with the bundled Python)', reached);
	check('screen A has a Download button and Choose another', (await win.locator('[data-testid="firstrun-buttons"] button').count()) === 2);
	check('no setup page: nothing says brew, uv or Terminal', !/brew|\buv\b|Terminal|\.gguf/i.test(await win.locator('body').innerText()));
} catch (error) {
	check(`first run: ${error.message}`, false);
} finally {
	await run.electronApp.close().catch(() => {});
	stopStore();
	await sleep(1000);
	for (const d of run.dirs) fs.rmSync(d, { recursive: true, force: true });
}

// ---- 2. a model file and a fake llama-server: the chat opens ----
const page = '<title>Margin smoke chat</title><p>ok</p>';
const fakeModel = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/health' ? '{"status":"ok"}' : page));

await new Promise((r) => fakeModel.listen(MODEL_PORT, '127.0.0.1', r));
run = await launch((home, data) => {
	fs.mkdirSync(path.join(data, 'models'), { recursive: true });
	fs.writeFileSync(path.join(data, 'models/smoke.gguf'), Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(64)]));

	return {};
});
try {
	const win = await run.electronApp.firstWindow();

	check('with a model file, the app goes to the chat (not first run)', await until(async () => win.url().startsWith(`http://127.0.0.1:${MODEL_PORT}`), 90000));
	check('the chat store the app started (bundled Python) answers', await until(() => up(STORE_PORT), 30000));
} catch (error) {
	check(`chat: ${error.message}`, false);
} finally {
	await run.electronApp.close().catch(() => {});
	stopStore();
	await new Promise((r) => fakeModel.close(r));
	await sleep(1000);
	for (const d of run.dirs) fs.rmSync(d, { recursive: true, force: true });
}
// ---- 3. after the app ran and quit, the signed bundle is unchanged (C-313: the bundled Python wrote __pycache__ into it) ----
if (!skipRuntime) {
	const pycache = pycacheDirs(runtime);
	const verdict = appVerifies(app);

	check(`no __pycache__ under runtime/ after the app ran (found ${pycache.length}${pycache.length ? `: ${pycache.slice(0, 3).join(', ')}` : ''})`, pycache.length === 0);
	check(`the app still verifies after it ran: codesign --verify --deep --strict${verdict.ok ? '' : ` (${verdict.output})`}`, verdict.ok);
}
check('nothing left on the spare ports', !(await up(MODEL_PORT)) && !(await up(STORE_PORT)));
process.exit(failed ? 1 : 0);
