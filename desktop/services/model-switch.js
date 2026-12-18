// Change the chat model safely (docs/plans/change-model.md 3.6). The store decides and remembers (store/src/chatstore/model_switch.py: switch.json, server.env);
// this file does the part only the desktop app can: restart llama-server, wait for the NEW model to answer, then commit, or roll back and restart the OLD one.
//
//   run(id)       ask the store to prepare (it refuses before touching anything), restart the model, wait for it, commit. On any failure or timeout: roll back,
//                 restart the old model, wait for it, and say in plain words what happened. The watchdog is held for the WHOLE time and released in every exit path.
//   recover()     at app start: a switch that was still pending (the app was closed in the middle) is finished if the new model is answering, else rolled back.
//
// "Answers" is the store's own health check (POST /api/model/health/check: the C-119 rule, a port that is open is not enough) AND the model that answers is the
// one asked for (active-model.json, which run.sh writes just before it starts llama-server) AND the process this app started is still alive.
// `loading` is never a failure: a 33 GB model takes minutes to load. Only `down` for longer than `downGraceMs`, `failing` twice in a row, an exited process, or
// `readyTimeoutMs` count. Nothing here ever deletes a model file or writes server.env: the store does, under its lock.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const GOOD = 'ok';
const LOADING = 'loading';

/** The reason code (store/src/chatstore/model_switch.py REASONS) for what llama-server wrote to its log while this start ran. '' when the lines say nothing we know. */
function reasonFromLog(text) {
	const t = String(text || '');

	if (/unknown pre-tokenizer|unknown model architecture|unsupported model architecture|unknown tokenizer model/i.test(t)) return 'too-new';
	if (/out of memory|failed to allocate|insufficient memory|cannot allocate memory|OutOfMemory|failed to create context|not enough memory/i.test(t)) return 'memory';
	if (/failed to open GGUF|invalid magic|gguf_init_from_file|failed to read|tensor .* data is not within the file|truncated|corrupt/i.test(t)) return 'unreadable';

	return '';
}

/** The log text written after `offset` bytes (llama-server.log is appended to, so only the lines of THIS start are read). Never throws. */
function logSince(file, offset) {
	try {
		const size = fs.statSync(file).size;
		const from = Math.max(offset, size - 65536);
		const fd = fs.openSync(file, 'r');
		const buf = Buffer.alloc(Math.max(0, size - from));

		try {
			fs.readSync(fd, buf, 0, buf.length, from);
		} finally {
			fs.closeSync(fd);
		}

		return buf.toString('utf8');
	} catch {
		return '';
	}
}

/**
 * deps:
 *   post(route, body)        -> { ok, status, data }   the store, with the page token AND the pairing token (a refusal has data.error)
 *   get(route)               -> { ok, status, data }   the store, page token only
 *   probe()                  -> 'ok' | 'loading' | 'failing' | 'down' | 'unknown'   the store's fresh health check ('unknown': the store did not answer)
 *   restartModel()           -> Promise   stop the model and start it again (the control panel's own restart, quiet); throws when it cannot
 *   modelProcess()           -> { exited: boolean, code } | null   the run.sh this app started last
 *   logFile                  path of llama-server.log
 *   hold(), release()        the watchdog must not touch the model between these
 *   screen: { begin(label), progress(title, detail), done(), failed(title, detail, { chooser }) }   what the window shows (optional). `chooser: false`: do not offer "Choose another model"
 *                            (the switch record is still pending: a model chosen there would be silently undone by the next recovery)
 *   readyTimeoutMs, downGraceMs, pollMs, rollbackWindowMs, commitWindowMs, sleep, now, log
 */
/** What a callback that is not given does: nothing. It is typed with what the real one is called with: a bare `() => {}` default is typed as taking no arguments, so tsc rejects every call that passes one. */
/** @type {(message: string) => void} */
const noLog = () => {};
/** @type {(answer: { ok?: boolean, status?: number }) => Promise<boolean>} */
const neverStop = async () => false;

function createModelSwitch(deps) {
	const { post, get, probe, restartModel, modelProcess, logFile, hold, release, log = noLog, screen = {}, readyTimeoutMs = 15 * 60 * 1000, downGraceMs = 60 * 1000, pollMs = 2000,
		rollbackWindowMs = 10 * 60 * 1000, commitWindowMs = 2 * 60 * 1000 } = deps;
	const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
	const now = deps.now ?? Date.now;
	let busy = false;

	const logSize = () => {
		try {
			return fs.statSync(logFile).size;
		} catch {
			return 0;
		}
	};

	/**
	 * Ask the store until it accepts, backing off (pollMs, doubling, at most 30 s between tries) for up to `windowMs`. The store may be restarting (its own watchdog is running)
	 * or the pairing may not be done yet; the going-back path must outlast that. `stop(answer)` ends it early on an answer that will not change.
	 */
	async function ask(route, body, windowMs, stop = neverStop) {
		const began = now();
		let wait = pollMs;
		let answer = await post(route, body);

		while (!answer.ok && !(await stop(answer)) && now() - began < windowMs) {
			await sleep(wait);
			wait = Math.min(wait * 2, 30000);
			answer = await post(route, body);
		}

		return answer;
	}

	/** What the store has recorded for the switch (a reply can be lost although the store did the work), or null when it cannot be read. */
	const recordedSwitch = async () => (await get('/api/models')).data?.switch ?? null;
	const settledSwitch = async () => {
		const record = await recordedSwitch();

		return record && record.state !== 'pending' ? record : null;
	};

	/**
	 * Commit the switch: the new model answered. A store that is only restarting must not cost the person a working model, so it is asked again for a while; before each
	 * new try the model must STILL be answering (it may have died while the store was away), and a reply that was lost is found by looking at what the store recorded.
	 * -> { ok: true } | { ok: false, reason }
	 */
	async function commitNow(view, expected) {
		const began = now();
		let wait = pollMs;
		let retried = false;

		for (;;) {
			if (retried && !((await probe()) === GOOD && (await get('/api/models')).data?.active?.model === expected)) return { ok: false, reason: 'failing' };
			const answer = await post('/api/models/switch/commit', {});

			if (answer.ok) return { ok: true };
			const record = await recordedSwitch();

			if (record?.state === 'done' && record.to?.id === view.to.id) return { ok: true };
			if (record && record.state !== 'pending') return { ok: false, reason: 'other' }; // already rolled back by someone else
			log(`model switch: the store would not commit (${answer.status})`);
			if ((answer.status >= 400 && answer.status < 500 && answer.status !== 403) || now() - began >= commitWindowMs) return { ok: false, reason: 'other' };
			await sleep(wait);
			wait = Math.min(wait * 2, 30000);
			retried = true;
		}
	}

	/** Wait until `file` is the model answering. -> { ok: true } | { ok: false, reason: <code> } */
	async function waitFor(file, label, offset, { adopted = false } = {}) {
		const began = now();
		let failing = 0;
		let wrong = 0;

		for (;;) {
			const waited = now() - began;
			const state = await probe();
			const proc = modelProcess();
			const gone = !adopted && proc !== null && proc.exited;

			if (state === GOOD) {
				const running = (await get('/api/models')).data?.active?.model;

				if (running === file && !gone) return { ok: true };
				if (gone) return { ok: false, reason: reasonFromLog(logSince(logFile, offset)) || 'exited' };
				wrong = wrong === 0 ? now() : wrong; // something answers, but it is not the model asked for: the old server is still there, or another program
				if (now() - wrong > downGraceMs) return { ok: false, reason: 'other' };
			} else {
				wrong = 0;
			}
			if (gone && state !== LOADING) return { ok: false, reason: reasonFromLog(logSince(logFile, offset)) || 'exited' };
			failing = state === 'failing' ? failing + 1 : 0;
			if (failing >= 2) return { ok: false, reason: reasonFromLog(logSince(logFile, offset)) || 'failing' };
			if (state === 'down' && waited > downGraceMs) return { ok: false, reason: reasonFromLog(logSince(logFile, offset)) || 'exited' };
			if (waited > readyTimeoutMs) return { ok: false, reason: reasonFromLog(logSince(logFile, offset)) || 'never-answered' };
			screen.progress?.(`Switching to ${label}`, `${Math.round(waited / 1000)}s so far. Loading a large model can take several minutes. Margin goes back to the old model if this one does not start.`);
			await sleep(pollMs);
		}
	}

	/** Put the old model back: the store restores server.env, then (only if the old model is not already answering) the model is restarted and awaited. */
	async function rollBack(view, reason, offset, windowMs = rollbackWindowMs) {
		screen.progress?.(`Going back to ${view.from.label}`, 'The new model did not start. Margin is putting the old one back.');
		// Stop asking when the store says the switch is already finished (a commit whose reply was lost): going back is then wrong, and a "could not go back" would be false.
		const answer = await ask('/api/models/switch/rollback', { reason }, windowMs, async (a) => a.status === 409 && (await settledSwitch()) !== null);

		if (!answer.ok) {
			const settled = await settledSwitch();

			if (settled?.state === 'done') return { ok: false, committed: true, label: settled.to.label };
			// The store would not put the setting back, however long it was asked. The record stays pending, so the next time Margin opens it finishes the job (recover()).
			log(`model switch: the store did not accept the rollback (${answer.status})`);
			return {
				ok: false,
				rolledBack: false,
				error: `Margin could not put ${view.from.label} back. Close Margin and open it again: it finishes going back to ${view.from.label} when it starts. If that does not help, open Systems > Chat model and check the setting.`
			};
		}
		const rolled = answer.data.switch;
		const oldFile = rolled.keys.from.MODEL_FILE;

		screen.progress?.(`Going back to ${rolled.from.label}`, 'The new model did not start. Loading the old one again.');
		// The old model may never have stopped (the restart failed before it did): then it is still answering and there is nothing to restart.
		const stillThere = (await probe()) === GOOD && (await get('/api/models')).data?.active?.model === oldFile;
		let back = { ok: stillThere };

		if (!stillThere) {
			const start = logSize();

			try {
				await restartModel();
				back = await waitFor(oldFile, rolled.from.label, start);
			} catch (error) {
				log(`model switch: the old model would not restart: ${error?.message || error}`);
				back = { ok: false };
			}
		}
		if (!back.ok) return { ok: false, rolledBack: true, oldFailed: true, error: `${rolled.sentence} ${rolled.from.label} did not start either. Choose another model.` };

		return { ok: false, rolledBack: true, error: rolled.sentence };
	}

	async function run(id) {
		if (busy) return { ok: false, error: 'Margin is already changing the model.' };
		busy = true;
		hold();
		let shown = false;

		try {
			let prepared = await post('/api/models/switch', { id });

			if (!prepared.ok && (prepared.status === 0 || prepared.status >= 500)) {
				// The reply may have been lost although the store prepared the switch (server.env already names the new model): carry on with what it recorded, never leave that behind.
				const record = await recordedSwitch();

				if (record?.state === 'pending' && record.to?.id === id) prepared = { ok: true, status: 200, data: { switch: record } };
			}
			if (!prepared.ok) return { ok: false, refused: true, error: prepared.data?.error || `The store said ${prepared.status}.` };
			const view = prepared.data.switch;
			const expected = view.keys.to.MODEL_FILE;
			const offset = logSize();

			log(`model switch: starting (${view.band})`);
			screen.begin?.(view.to.label);
			shown = true;
			let outcome;

			try {
				await restartModel();
				outcome = await waitFor(expected, view.to.label, offset);
			} catch (error) {
				log(`model switch: the restart failed: ${error?.message || error}`);
				outcome = { ok: false, reason: 'restart' };
			}
			if (outcome.ok) {
				const committed = await commitNow(view, expected);

				if (committed.ok) {
					log('model switch: done');
					screen.done?.();

					return { ok: true, switched: true, label: view.to.label, warning: view.warning || '' };
				}
				outcome = committed;
			}
			const result = await rollBack(view, outcome.reason, offset);

			if (result.committed) {
				screen.done?.();

				return { ok: true, switched: true, label: result.label, warning: view.warning || '' };
			}

			// The chat comes back only when the old model really is back. Otherwise the person is told what is wrong and what to do, and never sent to a chat that cannot answer.
			// "Choose another model" only when the record is closed (rolled back): while it is still pending, a model chosen there would be undone by the next start's recovery.
			if (result.oldFailed || result.rolledBack !== true) screen.failed?.(result.rolledBack === true ? 'The model did not start' : 'Margin could not go back to the old model', result.error, { chooser: result.rolledBack === true });
			else screen.done?.();

			return result;
		} catch (error) {
			log(`model switch: ${error?.message || error}`);
			const words = 'Margin could not change the model. Nothing was lost: the setting is saved with a way back, and the next time Margin opens it finishes going back.';

			if (shown) screen.failed?.('The model change stopped', words, { chooser: false }); // never leave the window on "Switching to ..."

			return { ok: false, error: words };
		} finally {
			busy = false;
			release();
		}
	}

	/**
	 * A switch left pending (the app was closed or crashed in the middle). Finished when the new model is the one answering (or is still loading);
	 * otherwise rolled back, and the old model is started if it is not already there. -> { ok, pending: false } when nothing was pending.
	 * It only shows the loading screen: the caller (the app's start) opens the chat itself afterwards, or shows its own failure.
	 */
	async function recover({ rollbackWindowMs: windowMs = rollbackWindowMs } = {}) {
		if (busy) return { ok: true, pending: false };
		const listed = await get('/api/models');
		const view = listed.data?.switch;

		if (!listed.ok || !view || view.state !== 'pending') return { ok: true, pending: false };
		busy = true;
		hold();
		try {
			const toFile = view.keys.to.MODEL_FILE;
			const running = (await get('/api/models')).data?.active?.model;
			const state = await probe();

			screen.begin?.(view.to.label);
			if (running === toFile && (state === GOOD || state === LOADING)) {
				const waited = await waitFor(toFile, view.to.label, logSize(), { adopted: true });

				if (waited.ok && (await commitNow(view, toFile)).ok) return { ok: true, pending: true, committed: true };
			}
			const result = await rollBack(view, 'interrupted', logSize(), windowMs);

			if (result.committed) return { ok: true, pending: true, committed: true };

			return { ...result, ok: result.rolledBack === true, pending: true, committed: false };
		} catch (error) {
			log(`model switch: recovery failed: ${error?.message || error}`);

			return { ok: false, pending: true, error: 'Margin could not finish the model change. Open Systems > Chat model to check it.' };
		} finally {
			busy = false;
			release();
		}
	}

	return { run, recover, busy: () => busy };
}

/** The logs folder's llama-server.log, where run.sh's tee writes (run.sh: LOGDIR/llama-server.log). */
const logFileIn = (logDir) => path.join(logDir, 'llama-server.log');

module.exports = { createModelSwitch, reasonFromLog, logSince, logFileIn };
