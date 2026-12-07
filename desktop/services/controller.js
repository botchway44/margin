// The control panel behind Home > Systems: see each part of the app and start, stop or restart it.
// It lives in the desktop app (not the page), so it still works when the chat store or the model is down:
// the page asks over IPC and this process does the work.
//
//   store    the chat store on :8124 (chats, settings, jobs)       start/stop/restart  (ONLY=store run.sh)
//   model    llama-server on :8123 (the chat model AND this page)  start/stop/restart  (ONLY=model run.sh)
//   sandbox  the sandbox machine and its proxy (Docker)            start/stop/reset    (through the store)
//   docker   OrbStack / Docker itself                              open                (open -a OrbStack)
//
// Stopping the model also takes this page away (llama-server serves it); the app shows its loading screen and
// reloads the page by itself when the model is back.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// What the Configure panel may set, and the only values each may take (run.sh reads ~/.llama-ui-lab/server.env).
const CONFIG = {
	CONTEXT: { default: '65536', values: ['8192', '16384', '32768', '65536', '131072', '262144'] },
	CACHE_TYPE: { default: 'q8_0', values: ['f16', 'q8_0', 'q4_0'] },
	GPU_LAYERS: { default: '99', test: (v) => /^\d{1,3}$/.test(v) && Number(v) <= 999 },
	PARALLEL: { default: '1', values: ['1', '2', '3', '4'] },
	FLASH_ATTN: { default: 'on', values: ['on', 'off'] },
	DRAFTER: { default: 'on', values: ['on', 'off'] },
	SUMMARIZER: { default: '1', values: ['1', '0'] },
	SUMMARY_IDLE: { default: '120', test: (v) => /^\d{1,5}$/.test(v) && Number(v) >= 10 }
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

function valid(key, value) {
	const rule = CONFIG[key];
	return Boolean(rule) && typeof value === 'string' && (rule.values ? rule.values.includes(value) : rule.test(value));
}

function createServicesController({ runSh, logDir, uiUrl, storeUrl, onModelGone, onModelBack, configFile, log = () => {} }) {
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
			execFile('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], (error, stdout) =>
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
	const port = (url) => Number(new URL(url).port);

	function startPart(only) {
		fs.mkdirSync(logDir, { recursive: true });
		const out = fs.openSync(path.join(logDir, 'desktop-services.log'), 'a');
		const child = spawn('bash', [runSh], { cwd: path.dirname(runSh), env: { ...process.env, ONLY: only }, stdio: ['ignore', out, out], detached: true });
		started.add(child.pid);
		child.on('exit', () => started.delete(child.pid));
		log(`started ${only} (pid ${child.pid})`);
	}

	async function stopPort(p) {
		for (const pid of await pidsOn(p)) {
			try {
				process.kill(pid, 'SIGTERM');
			} catch {
				/* already gone */
			}
		}
		const gone = await waitFor(async () => (await pidsOn(p)).length === 0, true, 15000);
		if (!gone) for (const pid of await pidsOn(p)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
	}

	async function status() {
		const [store, model] = await Promise.all([ok(`${storeUrl}/health`), ok(`${uiUrl}/health`)]);
		let sandbox = null;
		if (store) {
			try {
				sandbox = await json(`${storeUrl}/api/sandbox`);
			} catch {
				sandbox = null;
			}
		}
		return {
			store: { running: store, actions: store ? ['restart', 'stop'] : ['start'] },
			model: { running: model, actions: model ? ['restart', 'stop'] : ['start'] },
			sandbox: !store
				? { running: false, detail: 'needs the chat store', actions: [] }
				: !sandbox
					? { running: false, detail: 'not available', actions: [] }
					: !sandbox.dockerUp
						? { running: false, detail: 'Docker is not running', actions: ['open-docker'] }
						: { running: sandbox.sandbox === 'running', detail: sandbox.sandbox ?? 'not created yet', actions: sandbox.sandbox === 'running' ? ['stop', 'reset'] : ['start'] }
		};
	}

	async function act(name, action) {
		if (name === 'store') {
			if (action === 'stop' || action === 'restart') await stopPort(port(storeUrl));
			if (action === 'start' || action === 'restart') {
				startPart('store');
				if (!(await waitFor(() => ok(`${storeUrl}/health`), true, 60000))) throw new Error('the chat store did not start: see the logs');
			}
			return;
		}
		if (name === 'model') {
			if (action === 'stop' || action === 'restart') {
				onModelGone?.(action);
				await stopPort(port(uiUrl));
			}
			if (action === 'start' || action === 'restart') {
				startPart('model');
				// loading the model takes minutes: the app's loading screen waits and reloads this page
				onModelBack?.();
			}
			return;
		}
		if (name === 'sandbox') {
			if (!['start', 'stop', 'reset'].includes(action)) throw new Error('the sandbox can be started, stopped or reset');
			await json(`${storeUrl}/api/sandbox/${action}`, {});
			return;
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

	return {
		async run(action, args = {}) {
			try {
				if (action === 'status') return { ok: true, ...(await status()) };
				if (action === 'config-get') return { ok: true, config: readConfig(configFile), choices: Object.fromEntries(Object.entries(CONFIG).map(([k, c]) => [k, c.values ?? null])) };
				if (action === 'config-set') {
					const next = readConfig(configFile);
					for (const [key, value] of Object.entries(args.config ?? {})) {
						if (!valid(key, String(value))) throw new Error(`${key} cannot be "${value}"`);
						next[key] = String(value);
					}
					fs.mkdirSync(path.dirname(configFile), { recursive: true });
					fs.writeFileSync(configFile, Object.entries(next).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
					log(`saved server settings: ${JSON.stringify(next)}`);
					return { ok: true, config: next };
				}
				const result = await act(String(args.name), String(action));
				return { ok: true, ...(result ?? {}), ...(await status()) };
			} catch (error) {
				return { ok: false, error: String(error.message || error) };
			}
		},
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

module.exports = { createServicesController, readConfig, valid };
