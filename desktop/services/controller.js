// The control panel behind Home > Systems: see each part of the app and start, stop or restart it.
// It lives in the desktop app (not the page), so it still works when the chat store or the model is down:
// the page asks over IPC and this process does the work.
//
//   store    the chat store on :8124 (chats, settings, jobs)       start/stop/restart  (ONLY=store run.sh)
//   model    llama-server on :8123 (the chat model AND this page)  start/stop/restart  (ONLY=model run.sh)
//   sandbox  the sandbox machine and its proxy (Docker)            start/stop/reset    (through the store)
//   traces   Phoenix, the trace viewer, in Docker on 127.0.0.1:6026   start/stop/restart/open
//   search   SearXNG (web search for the model), in Docker on 127.0.0.1:8888   start/stop/restart
//   docker   OrbStack / Docker itself                              open                (open -a OrbStack)
//
// Stopping the model also takes this page away (llama-server serves it); the app shows its loading screen and
// reloads the page by itself when the model is back.
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dataDir } = require('../datadir');
const { decideBuild, verifiedStorePids, verifiedModelPids, lsofPath } = require('../stale');
const { pageToken: fetchPageToken } = require('../store-token');
const { createModelSwitch, logFileIn } = require('./model-switch');

// Phoenix (trace viewer): published on this Mac only. UI and OTLP/HTTP share the one port.
const PHOENIX = { container: 'llama-phoenix', image: 'arizephoenix/phoenix:latest', port: 6026, inner: 6006 };
PHOENIX.url = `http://127.0.0.1:${PHOENIX.port}`;

/** "ps -o etime=" ("12:04", "01:12:04", "3-01:12:04") as seconds. */
function elapsedSeconds(text) {
	const [days, rest] = String(text).trim().includes('-') ? String(text).trim().split('-') : ['0', String(text).trim()];
	const parts = rest.split(':').map(Number);
	while (parts.length < 3) parts.unshift(0);
	return Number(days) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
}

/** The docker run arguments for Phoenix: 127.0.0.1-only publish, data kept in `dataDir` (PHOENIX_WORKING_DIR). Auth is off: it is reachable only from this Mac, and with it on every span is refused (401). */
function phoenixRunArgs(dataDir) {
	return ['run', '-d', '--name', PHOENIX.container, '--restart', 'no', '-p', `127.0.0.1:${PHOENIX.port}:${PHOENIX.inner}`,
		'-v', `${dataDir}:/phoenix-data`, '-e', 'PHOENIX_WORKING_DIR=/phoenix-data', '-e', 'PHOENIX_ENABLE_AUTH=false', PHOENIX.image];
}

// SearXNG (web search the model can use): published on this Mac only. Its settings live in `dir` (mounted at /etc/searxng).
const SEARXNG = { container: 'llama-searxng', image: 'searxng/searxng:latest', port: 8888, inner: 8080 };
SEARXNG.url = `http://127.0.0.1:${SEARXNG.port}`;
SEARXNG.probe = `${SEARXNG.url}/search?q=test&format=json`;

/** The docker run arguments for SearXNG: 127.0.0.1-only publish, settings and data in `dir`. */
function searxngRunArgs(dir) {
	return ['run', '-d', '--name', SEARXNG.container, '--restart', 'no', '-p', `127.0.0.1:${SEARXNG.port}:${SEARXNG.inner}`, '-v', `${dir}:/etc/searxng`, SEARXNG.image];
}

/** The minimal settings.yml: JSON output on (without it the API answers 403) and a random secret key. Returns true when it wrote the file; an existing file (and its key) is never overwritten. The key is never logged. */
function writeSearxngSettings(dir, randomHex = () => crypto.randomBytes(32).toString('hex')) {
	const file = path.join(dir, 'settings.yml');
	fs.mkdirSync(dir, { recursive: true });
	if (fs.existsSync(file)) return false;
	const text = [
		'use_default_settings: true',
		'server:',
		`  secret_key: "${randomHex()}"`,
		'  limiter: false',
		'  image_proxy: false',
		'search:',
		'  formats:',
		'    - html',
		'    - json',
		'general:',
		'  instance_name: "Margin search"',
		''
	].join('\n');
	fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
	return true;
}

function findDocker(exists = fs.existsSync) {
	return ['/usr/local/bin/docker', '/opt/homebrew/bin/docker', path.join(os.homedir(), '.orbstack/bin/docker'), '/Applications/OrbStack.app/Contents/MacOS/xbin/docker'].find((p) => exists(p)) ?? 'docker';
}

// What the Configure panel may set, and the only values each may take (run.sh reads ~/.margin/server.env).
const CONFIG = {
	CONTEXT: { default: '65536', values: ['8192', '16384', '32768', '65536', '131072', '262144'] },
	CACHE_TYPE: { default: 'q8_0', values: ['f16', 'q8_0', 'q4_0'] },
	GPU_LAYERS: { default: '99', test: (v) => /^\d{1,3}$/.test(v) && Number(v) <= 999 },
	PARALLEL: { default: '1', values: ['1', '2', '3', '4'] },
	FLASH_ATTN: { default: 'on', values: ['on', 'off'] },
	DRAFTER: { default: 'on', values: ['on', 'off'] },
	SUMMARIZER: { default: '1', values: ['1', '0'] },
	SUMMARY_IDLE: { default: '120', test: (v) => /^\d{1,5}$/.test(v) && Number(v) >= 10 },
	IDLE_SLEEP: { default: '600', values: ['0', '300', '600', '1800', '3600'] },
	// Speed settings: read from the file only, with no field in the Configure dialog (see docs/PERFORMANCE.md).
	UBATCH: { default: '2048', values: ['512', '1024', '2048'] },
	DRAFT_N: { default: '2', values: ['1', '2', '3', '4'] },
	CACHE_RAM: { default: '8192', values: ['0', '4096', '8192', '16384'] },
	CHECKPOINT_STEP: { default: '2048', values: ['1024', '2048', '4096', '8192'] }
};

function readConfig(file) {
	const out = Object.fromEntries(Object.entries(CONFIG).map(([k, c]) => [k, c.default]));
	try {
		for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
			const [key, value] = line.split('=');
			if (CONFIG[key] && valid(key, value)) out[key] = value;
		}
	} catch {
		/* no file yet: the defaults */
	}
	return out;
}

// The file names the chat store writes after a download or a model change (store/src/chatstore/firstrun_state.py, model_env.py): the chat model, the drafter and vision file bound to it,
// the summary model and the meaning-search model. The dialog never sets them, but saving it must not lose them (a lost MTP_FILE would turn the drafter off). Keep in step with run.sh's allowed keys and model_env.KEYS.
const FILE_KEYS = ['MODEL_FILE', 'MTP_FILE', 'MMPROJ_FILE', 'SUMMARY_FILE', 'EMBEDDING_FILE'];
const fileNameOk = (v) => typeof v === 'string' && v.length <= 200 && /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.gguf$/i.test(v) && !v.includes('..');

function keptFileNames(file) {
	const kept = {};
	try {
		for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
			const at = line.indexOf('=');
			const key = line.slice(0, at);
			const value = line.slice(at + 1);
			if (at > 0 && FILE_KEYS.includes(key) && !(key in kept) && fileNameOk(value)) kept[key] = value; // run.sh reads the first line of a key
		}
	} catch {
		/* no file yet */
	}
	return kept;
}

// The ONE lock on server.env, shared with the chat store (store/src/chatstore/firstrun_state.py env_lock takes the same file the same way):
// `server.env.lock` beside it, made with an exclusive create and holding our process id. Read, merge and write happen inside it.
// Another process's lock older than 10 s, or whose process is gone, is broken, so a crash never blocks saving.
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 20_000;

// Tests only: widen the gap between "this lock is stale" and "move it away" so a race can be forced. Never active unless MARGIN_TEST=1.
function testGap() {
	const ms = Number.parseInt(process.env.MARGIN_TEST_LOCK_GAP_MS ?? '', 10);

	if (process.env.MARGIN_TEST === '1' && ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** True only when no process has this id. A number no process can have (out of range for the system) is gone; zero or negative is not an id at all, so unknown (false). */
function pidIsGone(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
	} catch (error) {
		// a positive whole number that node refuses (ERR_INVALID_ARG_TYPE or ERR_OUT_OF_RANGE, depending on the version) is bigger than any process id
		return error.code === 'ESRCH' || error.code === 'ERR_INVALID_ARG_TYPE' || error.code === 'ERR_OUT_OF_RANGE';
	}

	return false;
}

/** Remove `<file>.<pid>.<time>.tmp` files a killed writer left behind: only those of a process that is gone and older than the stale age. */
function sweepTempFiles(file) {
	const dir = path.dirname(file);
	const prefix = `${path.basename(file)}.`;
	let names = [];

	try {
		names = fs.readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		const match = name.startsWith(prefix) ? /^(\d+)\.\d+\.tmp$/.exec(name.slice(prefix.length)) : null;

		if (!match || !pidIsGone(Number.parseInt(match[1], 10))) continue;
		try {
			if (Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > LOCK_STALE_MS) fs.rmSync(path.join(dir, name), { force: true });
		} catch {
			/* already gone */
		}
	}
}

/** The inode of the lock file when it is stale (older than the limit, or held by a process that is gone), else null. */
function staleInode(lock) {
	try {
		const info = fs.statSync(lock);

		if (Date.now() - info.mtimeMs > LOCK_STALE_MS) return info.ino;

		return pidIsGone(Number.parseInt(fs.readFileSync(lock, 'utf8'), 10)) ? info.ino : null;
	} catch {
		return null;
	}
}

function withEnvLock(file, work) {
	const lock = `${file}.lock`;
	const deadline = Date.now() + LOCK_WAIT_MS;
	let mine;

	fs.mkdirSync(path.dirname(file), { recursive: true });
	for (;;) {
		try {
			const fd = fs.openSync(lock, 'wx', 0o600);

			try {
				mine = fs.fstatSync(fd).ino;
				fs.writeSync(fd, `${process.pid}\n`);
			} finally {
				fs.closeSync(fd);
			}
			break;
		} catch (error) {
			if (error.code !== 'EEXIST') throw error;
			const stale = staleInode(lock);

			if (stale !== null) {
				testGap();
				const broken = `${lock}.broken.${process.pid}`;

				try {
					fs.renameSync(lock, broken); // atomic: of two breakers only one succeeds
					// a fresh lock took the stale one's place before we moved it: put it back. Known limits (the algorithm is kept on purpose):
					// between the rename-away and the hard link the lock path is EMPTY. A third writer can take it in that moment; the put-back then
					// fails and the original holder loses its lock while it is still working. That needs a stale lock plus three writers within
					// microseconds. Also, on Linux a freed inode number can be reused, so the inode check can be fooled (release builds are macOS).
					// A `server.env.lock.broken.<pid>` file left by a breaker killed mid-break is not swept.
					if (fs.statSync(broken).ino !== stale) fs.linkSync(broken, lock);
				} catch {
					/* someone else broke it first, or a newer lock already exists */
				}
				fs.rmSync(broken, { force: true });
				continue;
			}
			if (Date.now() > deadline) throw new Error('server.env is busy: another save is holding its lock');
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
		}
	}
	try {
		sweepTempFiles(file);

		return work();
	} finally {
		// only the lock this writer made: after being broken as stale, the file at this path may be the next writer's
		try {
			if (fs.statSync(lock).ino === mine) fs.rmSync(lock, { force: true });
		} catch {
			/* already gone */
		}
	}
}

function writeConfigAtomic(file, entries) {
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;

	try {
		fs.writeFileSync(tmp, Object.entries(entries).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
		fs.renameSync(tmp, file);
	} catch (error) {
		fs.rmSync(tmp, { force: true });
		throw error;
	}
}

function valid(key, value) {
	const rule = CONFIG[key];
	return Boolean(rule) && typeof value === 'string' && (rule.values ? rule.values.includes(value) : rule.test(value));
}

function createServicesController({ runSh, logDir, uiUrl, storeUrl, onModelGone, onModelBack, modelSwitchScreen, bridgeToken = () => undefined, modelSwitchTimes = {}, configFile, phoenixDir = path.join(dataDir(), 'phoenix'), searxngDir = path.join(dataDir(), 'searxng'), docker = findDocker(), openUrl = () => {}, log = () => {}, expectedBuild = () => null }) {
	const started = new Set(); // process groups this controller started, stopped with the app

	const ok = async (url) => {
		try {
			return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
		} catch {
			return false;
		}
	};
	const json = async (url, body) => {
		const response = await fetch(url, {
			method: body ? 'POST' : 'GET',
			headers: body ? { 'content-type': 'application/json' } : undefined,
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(body ? 60000 : 3000)
		});
		const data = await response.json();
		if (!response.ok) throw new Error(data.error || `the store said ${response.status}`);
		return data;
	};
	const pidsOn = (port) =>
		new Promise((resolve) =>
			execFile(lsofPath(), ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], (error, stdout) =>
				resolve(error ? [] : stdout.split('\n').map(Number).filter((n) => n > 0))
			)
		);
	const waitFor = async (check, want, ms) => {
		for (let t = 0; t < ms; t += 500) {
			if ((await check()) === want) return true;
			await new Promise((r) => setTimeout(r, 500));
		}
		return false;
	};
	const dockerRunFor = (timeout, ...args) =>
		new Promise((resolve) => execFile(docker, args, { timeout }, (error, stdout, stderr) => resolve({ error, out: String(stdout).trim(), err: String(stderr).trim() })));
	const dockerRun = (...args) => dockerRunFor(120000, ...args);
	/** When the process listening on `port` started (epoch seconds), or undefined: the Systems rows say "Running since 12:04". */
	const sinceOfPort = async (p) => {
		const [pid] = await pidsOn(p);
		if (!pid) return undefined;
		return new Promise((resolve) =>
			execFile('ps', ['-o', 'etime=', '-p', String(pid)], (error, stdout) => resolve(error ? undefined : Math.floor(Date.now() / 1000) - elapsedSeconds(stdout)))
		);
	};
	/** When a Docker container last started (epoch seconds), or undefined. */
	const sinceOfContainer = async (name) => {
		const r = await dockerRun('inspect', '--format', '{{.State.StartedAt}}', name);
		const t = r.error ? NaN : Date.parse(r.out);
		return Number.isFinite(t) ? Math.floor(t / 1000) : undefined;
	};
	const phoenixState = async () => {
		const r = await dockerRun('inspect', '--format', '{{.State.Status}}', PHOENIX.container);
		return r.error ? null : r.out;
	};
	async function phoenixStatus() {
		const info = await dockerRun('info', '--format', '{{.ServerVersion}}');
		if (info.error) return { running: false, detail: 'Docker is not running', actions: ['open-docker'], url: PHOENIX.url };
		const state = await phoenixState();
		const up = state === 'running' && (await ok(PHOENIX.url));
		const detail = state === 'running' && !up ? 'starting' : undefined;
		return { running: up, since: up ? await sinceOfContainer(PHOENIX.container) : undefined, detail, url: PHOENIX.url, actions: state === 'running' ? ['open', 'restart', 'stop'] : ['start'] };
	}
	async function phoenixAct(action) {
		if (action === 'open') {
			openUrl(PHOENIX.url);
			return;
		}
		if (action === 'stop' || action === 'restart') await dockerRun('rm', '-f', PHOENIX.container); // data is in the mount, not the container
		if (action === 'start' || action === 'restart') {
			fs.mkdirSync(phoenixDir, { recursive: true });
			if ((await phoenixState()) === null) {
				const r = await dockerRun(...phoenixRunArgs(phoenixDir));
				if (r.error) throw new Error(`Phoenix did not start: ${r.err.slice(0, 200) || 'is Docker running?'}`);
			} else await dockerRun('start', PHOENIX.container);
			if (!(await waitFor(() => ok(PHOENIX.url), true, 60000))) throw new Error('Phoenix did not answer: see the logs');
		}
	}
	// SearXNG: the first start pulls the image (100-200 MB), so it gets a 5 minute budget and says "Starting..." meanwhile
	let searchStarting = false;
	let searchGoodUntil = 0;
	const searchAnswers = async () => {
		if (Date.now() < searchGoodUntil) return true; // a real search is not run on every poll
		try {
			const response = await fetch(SEARXNG.probe, { signal: AbortSignal.timeout(8000) });
			if (!response.ok) return false;
			const data = await response.json();
			const good = typeof data === 'object' && data !== null && Array.isArray(data.results);
			if (good) searchGoodUntil = Date.now() + 60000;
			return good;
		} catch {
			return false;
		}
	};
	async function searchStatus() {
		const info = await dockerRun('info', '--format', '{{.ServerVersion}}');
		if (info.error) return { running: false, detail: 'Docker is not running', actions: ['open-docker'], url: SEARXNG.url };
		if (searchStarting) return { running: false, detail: 'Starting... (the first start downloads about 150 MB)', actions: [], url: SEARXNG.url };
		const r = await dockerRun('inspect', '--format', '{{.State.Status}}', SEARXNG.container);
		const state = r.error ? null : r.out;
		const up = state === 'running' && (await searchAnswers());
		return { running: up, since: up ? await sinceOfContainer(SEARXNG.container) : undefined, detail: state === 'running' && !up ? 'Starting...' : undefined, url: SEARXNG.url, actions: state === 'running' ? ['restart', 'stop'] : ['start'] };
	}
	async function searchAct(action) {
		if (searchStarting) throw new Error('Web search is already starting');
		if (action === 'stop' || action === 'restart') {
			searchGoodUntil = 0;
			await dockerRun('rm', '-f', SEARXNG.container); // settings are in the mount, not the container
		}
		if (action === 'start' || action === 'restart') {
			searchStarting = true;
			try {
				writeSearxngSettings(searxngDir);
				await dockerRun('rm', '-f', SEARXNG.container); // a stopped container of the same name would make `run` fail
				const r = await dockerRunFor(300000, ...searxngRunArgs(searxngDir));
				if (r.error) {
					await dockerRun('rm', '-f', SEARXNG.container); // a half-made container would block the next start
					throw new Error(`Web search did not start: ${r.err.slice(0, 200) || 'is Docker running?'}`);
				}
				if (!(await waitFor(searchAnswers, true, 90000))) throw new Error('Web search did not answer: see the logs');
			} finally {
				searchStarting = false;
			}
		}
	}
	const port = (url) => Number(new URL(url).port);

	// C-187: what the app's watchdog must respect. A part the person Stopped stays down; while the panel itself is
	// restarting a part (it is down for a moment on purpose) the watchdog waits.
	const stoppedByPerson = new Set();
	let panelBusy = 0;
	let modelHeld = 0; // a model switch is under way: the watchdog leaves the MODEL alone (it would restart a failing new model instead of letting the switch go back), never the store

	function noteAction(name, action) {
		if (action === 'stop') stoppedByPerson.add(name);
		if (action === 'start' || action === 'restart') stoppedByPerson.delete(name);
	}

	const lastStart = new Map(); // part -> { exited, code } of the run.sh this controller started last (a model switch waits on it)

	function startPart(only) {
		fs.mkdirSync(logDir, { recursive: true });
		const out = fs.openSync(path.join(logDir, 'desktop-services.log'), 'a');
		const child = spawn('bash', [runSh], { cwd: path.dirname(runSh), env: { ...process.env, ONLY: only }, stdio: ['ignore', out, out], detached: true });
		const record = { exited: false, code: null };
		lastStart.set(only, record);
		started.add(child.pid);
		child.on('exit', (code) => {
			started.delete(child.pid);
			record.exited = true;
			record.code = code;
		});
		fs.closeSync(out); // the child holds its own copy
		log(`started ${only} (pid ${child.pid})`);
	}

	/** Stops the chat model on its port, and ONLY if the process there really is llama-server (never anything else that happens to hold the port). */
	async function stopModel() {
		const p = port(uiUrl);
		const { ok: mine, foreign } = await verifiedModelPids(p);

		if (!mine.length && foreign.length) throw new Error(`port ${p} is held by something that is not the chat model (process ${foreign.join(', ')}), so Margin left it alone`);
		for (const pid of mine) {
			try {
				process.kill(pid, 'SIGTERM');
			} catch {
				/* already gone */
			}
		}
		const gone = await waitFor(async () => (await pidsOn(p)).length === 0, true, 15000);
		if (!gone) for (const pid of mine) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
	}

	/** Stops the chat store on its port, and ONLY if the process there really is the chat store (never llama-server or anything else). */
	async function stopStore() {
		const p = port(storeUrl);
		const { ok: mine, foreign } = await verifiedStorePids(p);

		if (!mine.length && foreign.length) throw new Error(`port ${p} is held by something that is not the chat store (process ${foreign.join(', ')}), so Margin left it alone`);
		for (const pid of mine) {
			try {
				process.kill(pid, 'SIGTERM');
			} catch {
				/* already gone */
			}
		}
		if (!(await waitFor(async () => (await pidsOn(p)).length === 0, true, 15000))) {
			for (const pid of mine) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
			if (!(await waitFor(async () => (await pidsOn(p)).length === 0, true, 5000))) throw new Error(`the old chat store did not stop (port ${p} is still busy)`);
		}
	}

	/** The store's own report of its build, compared with the build this app ships: 'ok' | 'stale' | 'down'. */
	async function buildState() {
		try {
			const response = await fetch(`${storeUrl}/health`, { signal: AbortSignal.timeout(1500) });

			return decideBuild(expectedBuild(), response.ok ? await response.json() : null);
		} catch {
			return decideBuild(expectedBuild(), null);
		}
	}

	async function status() {
		const [store, model] = await Promise.all([ok(`${storeUrl}/health`), ok(`${uiUrl}/health`)]);
		const stale = store && (await buildState()) === 'stale';
		let sandbox = null;
		if (store) {
			try {
				sandbox = await json(`${storeUrl}/api/sandbox`);
			} catch {
				sandbox = null;
			}
		}
		return {
			traces: await phoenixStatus(),
			search: await searchStatus(),
			store: { running: store, since: store ? await sinceOfPort(port(storeUrl)) : undefined, detail: stale ? 'Older than this app. Restart it to use the newest features.' : undefined, stale, actions: store ? ['restart', 'stop'] : ['start'] },
			model: { running: model, since: model ? await sinceOfPort(port(uiUrl)) : undefined, actions: model ? ['restart', 'stop'] : ['start'] },
			sandbox: !store
				? { running: false, detail: 'needs the chat store', actions: [] }
				: !sandbox
					? { running: false, detail: 'not available', actions: [] }
					: !sandbox.dockerUp
						? { running: false, detail: 'Docker is not running', actions: ['open-docker'] }
						: { running: sandbox.sandbox === 'running', since: sandbox.since ?? undefined, detail: sandbox.sandbox ?? 'not created yet', actions: sandbox.sandbox === 'running' ? ['stop', 'reset'] : ['start'] }
		};
	}

	/** quiet: no loading screen and no waiting for the page (first run restarts the model while its own page stays up). */
	async function act(name, action, quiet = false) {
		if (name === 'store') {
			noteAction('store', action);
			if (action === 'stop' || action === 'restart') await stopStore();
			if (action === 'start' || action === 'restart') {
				startPart('store');
				if (!(await waitFor(() => ok(`${storeUrl}/health`), true, 60000))) throw new Error('the chat store did not start: see the logs');
			}
			return;
		}
		if (name === 'model') {
			noteAction('model', action);
			if (action === 'stop' || action === 'restart') {
				if (!quiet) onModelGone?.(action);
				await stopModel();
			}
			if (action === 'start' || action === 'restart') {
				startPart('model');
				// loading the model takes minutes: the app's loading screen waits and reloads this page
				if (!quiet) onModelBack?.();
			}
			return;
		}
		if (name === 'sandbox') {
			if (!['start', 'stop', 'reset'].includes(action)) throw new Error('the sandbox can be started, stopped or reset');
			await json(`${storeUrl}/api/sandbox/${action}`, {});
			return;
		}
		if (name === 'traces') {
			if (!['start', 'stop', 'restart', 'open'].includes(action)) throw new Error('Phoenix can be started, stopped, restarted or opened');
			return phoenixAct(action);
		}
		if (name === 'search') {
			if (!['start', 'stop', 'restart'].includes(action)) throw new Error('Web search can be started, stopped or restarted');
			return searchAct(action);
		}
		if (name === 'docker' && action === 'open-docker') {
			spawn('open', ['-a', 'OrbStack'], { detached: true, stdio: 'ignore' }).unref();
			return;
		}
		if (name === 'logs') {
			return { path: logDir };
		}
		throw new Error(`unknown: ${name} ${action}`);
	}

	// ---- changing the chat model (docs/plans/change-model.md 3.6, services/model-switch.js) ----
	// The store decides and writes server.env; this controller restarts llama-server. Both of the store's tokens are sent: the page token (the app asks for it the way
	// the page does) and the pairing token only this app holds, so a web page cannot start a switch by itself.
	const storeCall = async (method, route, body) => {
		try {
			const paired = bridgeToken();
			const headers = { 'x-margin-ui': await fetchPageToken(fetch, storeUrl, uiUrl), ...(paired ? { 'x-bridge-token': paired } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
			const response = await fetch(`${storeUrl}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
			const data = await response.json().catch(() => ({}));

			return { ok: response.ok, status: response.status, data };
		} catch {
			return { ok: false, status: 0, data: { error: 'The chat store did not answer.' } };
		}
	};
	const switcher = createModelSwitch({
		post: (route, body) => storeCall('POST', route, body),
		get: (route) => storeCall('GET', route),
		probe: async () => {
			const answer = await storeCall('POST', '/api/model/health/check', {});

			return answer.ok && typeof answer.data.state === 'string' ? answer.data.state : 'unknown';
		},
		restartModel: () => act('model', 'restart', true),
		modelProcess: () => lastStart.get('model') ?? null,
		logFile: logFileIn(logDir),
		hold: () => { modelHeld++; }, // for the WHOLE switch, the waiting included. Only the model: the store's watchdog keeps working, because the switch cannot finish or go back without the store
		release: () => { modelHeld--; },
		screen: modelSwitchScreen,
		log,
		...modelSwitchTimes
	});

	return {
		async run(action, args = {}) {
			try {
				if (action === 'status') return { ok: true, ...(await status()) };
				if (action === 'build') return { ok: true, state: await buildState() };
				if (action === 'switch-model') return typeof args.id === 'string' && args.id ? await switcher.run(args.id) : { ok: false, error: 'Say which model to use.' };
				if (action === 'recover-switch') return await switcher.recover({ rollbackWindowMs: Number.isFinite(args.rollbackWindowMs) && args.rollbackWindowMs > 0 ? args.rollbackWindowMs : undefined }); // a switch the app was closed in the middle of: finished or rolled back before the chat opens
				if (action === 'config-get') return { ok: true, config: readConfig(configFile), choices: Object.fromEntries(Object.entries(CONFIG).map(([k, c]) => [k, c.values ?? null])) };
				if (action === 'config-set') {
					const changes = {};
					for (const [key, value] of Object.entries(args.config ?? {})) {
						if (!valid(key, String(value))) throw new Error(`${key} cannot be "${value}"`);
						changes[key] = String(value);
					}
					// Read, merge and write inside the shared lock, so a name the chat store saved a moment ago is kept; the file is replaced whole (temp file, then rename).
					const next = withEnvLock(configFile, () => {
						const merged = { ...readConfig(configFile), ...changes };

						writeConfigAtomic(configFile, { ...merged, ...keptFileNames(configFile) });

						return merged;
					});
					log(`saved server settings: ${JSON.stringify(next)}`);
					return { ok: true, config: next };
				}
				if (switcher.busy() && (args.name === 'model' || args.name === 'store') && ['start', 'stop', 'restart'].includes(String(action))) {
					return { ok: false, error: 'Margin is changing the model. Wait until it has finished, then try again.' };
				}
				panelBusy++;
				let result;
				try {
					result = await act(String(args.name), String(action), args.quiet === true);
				} finally {
					panelBusy--;
				}
				return { ok: true, ...(result ?? {}), ...(await status()) };
			} catch (error) {
				return { ok: false, error: String(error.message || error) };
			}
		},
		/** false after the person pressed Stop on that part, or while the panel is acting: the app's watchdog then leaves it alone */
		/** start one part and wait for it (the watchdog's start): the same code as the panel's Start, without the full status report */
		startPart: (name, quiet = false) => act(name, 'start', quiet),
		partWanted: (name) => !stoppedByPerson.has(name) && panelBusy === 0 && !(name === 'model' && modelHeld > 0),
		/** stop what this controller started (only called when the app also owns the servers it started) */
		dispose() {
			for (const pid of started) {
				try {
					process.kill(-pid, 'SIGTERM');
				} catch {
					/* gone */
				}
			}
		}
	};
}

/** What the chat page may ask of the control panel: everything except `quiet`, which only the app's own first-run code uses (it keeps the window where it is). */
function fromPage(args) {
	const { quiet, ...rest } = args ?? {};

	return rest;
}

module.exports = { fromPage, withEnvLock, elapsedSeconds, createServicesController, readConfig, valid, phoenixRunArgs, searxngRunArgs, writeSearxngSettings, findDocker, PHOENIX, SEARXNG };
