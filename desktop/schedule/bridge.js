'use strict';
// The signed-in browser bridge, the desktop app's part (the store's part is store/src/chatstore/bridge.py).
// A scheduled job marked "signedIn" uses the browser the person signs in to here (browser/controller.js), not the empty
// headless one. The store cannot drive this app, so this module long-polls the store for requests, does each one in the
// agent browser, and posts the answer back. It works only while the app is open.
//
// Rules kept here:
//   - the pairing token is random, made at start, held in memory only, and sent with every poll and answer;
//   - a run's tabs are its own: opened in the background (never docked or focused), at most MAX_TABS per run, and it can
//     only act on tabs it opened; `end` (or 25 idle minutes) closes them;
//   - it never types into a password field: a login is the person's to do (the run hands over instead);
//   - what a page may reach is unchanged: every open goes through the controller's urlAllowed and the egress proxy.
const crypto = require('node:crypto');

const MAX_TABS = 4;
const IDLE_MS = 25 * 60 * 1000;
const ACTIONS = new Set(['open', 'snapshot', 'click', 'type', 'select', 'press', 'scroll', 'back', 'eval', 'close']);

function createSignedInBridge({ storeUrl, browser, onLog = () => {}, fetchImpl = fetch, waitSeconds = 25, retryMs = 3000 }) {
	const token = crypto.randomBytes(24).toString('hex');
	const runs = new Map(); // run id -> { tabs: Set, last: ms }
	let stopped = false;
	let timer = null;
	let abort = null;
	let paired = false;

	const send = async (method, route, body, extraHeaders = {}, ms = 5000) => {
		const response = await fetchImpl(`${storeUrl}${route}`, {
			method,
			headers: { ...(body ? { 'content-type': 'application/json' } : {}), 'x-bridge-token': token, ...extraHeaders },
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.any([AbortSignal.timeout(ms), ...(abort ? [abort.signal] : [])])
		});
		const data = await response.json().catch(() => ({}));

		if (!response.ok) {
			const error = new Error(data.error || `the store said ${response.status}`);

			error.status = response.status;
			throw error;
		}

		return data;
	};

	function runOf(id) {
		if (!runs.has(id)) runs.set(id, { tabs: new Set(), last: Date.now() });
		const run = runs.get(id);

		run.last = Date.now();

		return run;
	}

	async function endRun(id) {
		const run = runs.get(id);

		runs.delete(id);
		if (run) for (const tab of run.tabs) await browser.run('close', { tab }).catch(() => {});
	}

	/** Do one request from the store. Never throws: a failure is an answer the run can read. */
	async function execute(request) {
		try {
			const { action, run: id } = request;

			if (typeof id !== 'string' || !id) return { ok: false, error: 'no run id' };
			if (action === 'end') {
				await endRun(id);

				return { ok: true };
			}
			if (!ACTIONS.has(action)) return { ok: false, error: `unknown action ${action}` };
			const run = runOf(id);

			if (action === 'open') {
				if (run.tabs.size >= MAX_TABS) return { ok: false, error: `this job already has ${MAX_TABS} tabs open: close one first` };
				const reply = await browser.run('open', { url: String(request.url), hidden: true });

				if (reply.ok) run.tabs.add(reply.tab);

				return reply;
			}
			const tab = Number(request.tab);

			if (!run.tabs.has(tab)) return { ok: false, error: 'that tab was not opened by this job: open your own with browser_open' };
			const args = { tab };

			for (const key of ['ref', 'text', 'submit', 'option', 'key', 'direction', 'js']) if (request[key] !== undefined) args[key] = request[key];
			if (action === 'type') args.noPassword = true;
			const reply = await browser.run(action, args);

			if (action === 'close' && reply.ok) run.tabs.delete(tab);

			return reply;
		} catch (error) {
			return { ok: false, error: String(error.message || error).split('\n')[0].slice(0, 300) };
		}
	}

	async function answer(request) {
		const reply = await execute(request);

		await send('POST', '/api/bridge/result', { token, id: request.id, reply }).catch((error) => onLog(`bridge: could not send an answer: ${error.message}`));
	}

	async function hello() {
		await send('POST', '/api/bridge/hello', { token });
		paired = true;
	}

	/** One round: pair if needed, ask for work (waits up to waitSeconds), start what comes. Returns what it did. */
	async function pollOnce() {
		if (!paired) await hello();
		const data = await send('GET', `/api/bridge/next?wait=${waitSeconds}`, null, {}, (waitSeconds + 10) * 1000);

		if (data.request) {
			answer(data.request).catch(() => {}); // not awaited: the next poll goes on while a slow page loads, so the store sees the app as connected

			return { got: true };
		}

		return { got: false };
	}

	async function loop() {
		abort = new AbortController();
		while (!stopped) {
			try {
				await pollOnce();
			} catch (error) {
				if (stopped) return;
				paired = false; // a restarted store, or a refused token: pair again
				onLog(`bridge: ${error.message}`);
				await new Promise((r) => setTimeout(r, retryMs));
			}
		}
	}

	function start() {
		loop().catch((error) => onLog(`bridge stopped: ${error.message}`));
		timer = setInterval(() => {
			for (const [id, run] of runs) if (Date.now() - run.last > IDLE_MS) endRun(id).catch(() => {});
		}, 60_000);
		timer.unref?.();
	}

	function dispose() {
		stopped = true;
		clearInterval(timer);
		if (abort) abort.abort();
		for (const id of [...runs.keys()]) endRun(id).catch(() => {});
	}

	return { start, dispose, execute, pollOnce, runs, token: () => token, isPaired: () => paired };
}

module.exports = { createSignedInBridge, MAX_TABS };
