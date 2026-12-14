// The impure side of first run: asks the store about the downloads, sends the person's choices to it, starts the chat model when the machine says
// so, and keeps the little state the machine needs (which screen, which model was picked, how long the model has been starting).
// Everything it touches from outside is injected, so a test drives it with a real store on spare ports and a fake model server.
// The store is reached from here (the main process) with the page token; the first-run page never holds the token.
'use strict';

const { describe } = require('./machine');
const { postDownloads } = require('../store-token');

/**
 * createFirstRun({ mode?, onUseModel?, chooseAgain?, storeUrl, uiUrl, probe, fetch, startStore, startModel, modelHealth, pickFile, moveToApplications, isInApplications, openLog, onReady, log, now, modelTimeoutMs })
 *   probe()                 the readings of this Mac (probe.js)
 *   modelHealth()           'up' | 'alive' | 'down' for the chat model's port
 *   startStore()/startModel()  start that service alone (ONLY=store / ONLY=model run.sh)
 *   pickFile()              the native file dialog: a path or null
 * mode: 'firstrun' (the default) or 'change' (opened from Models, docs/plans/change-model.md 3.1): a download is asked for with use:false (the store lists the model and never names it in server.env),
 *   no model is ever started from here, "pick a file" is not offered, and the store is told to forget an old finished choice at open (a download that is still running is kept).
 *   onUseModel(id): "Use this model" on the ready screen (main.js closes the window and opens that model's page, where S4's one question asks).
 * chooseAgain: true when the chooser is opened from a model that will not start (or is gone): the first time the store answers, it is told to go back to choosing (POST /api/downloads/choose-again), so an old "done" does not jump straight to "starting".
 * Returns { tick, state, run }. tick() looks again and acts (resume once at open, start the model); state() is the last look; run(action, arg) is the person's click.
 */
function createFirstRun(deps) {
	const fetchFn = deps.fetch || fetch;
	const now = deps.now || Date.now;
	const log = deps.log || (() => {});
	const modelTimeoutMs = deps.modelTimeoutMs || 15 * 60 * 1000;
	const change = deps.mode === 'change';
	const ui = { mode: change ? 'change' : 'firstrun', inApplications: true, view: 'suggest', picked: null, summaryAck: false, modelHealth: 'down', modelFailed: false, modelReason: '', launchResumed: false, modelWaitedSeconds: 0, modelTimeoutSeconds: Math.round(modelTimeoutMs / 1000) };
	let last = null;
	let modelStartedAt = null;
	let storeAsked = false;
	let modelEverStarted = false; // this app started a model already: starting again means replacing that one, not trusting a port that still answers
	let readyFired = false;
	let choseAgain = !(deps.chooseAgain || change);
	let busy = null;

	async function readStore() {
		try {
			const r = await fetchFn(`${deps.storeUrl}/api/downloads/status`, { signal: AbortSignal.timeout(3000) });

			return r.ok ? await r.json() : null;
		} catch {
			return null;
		}
	}

	async function send(action, body) {
		try {
			const r = await postDownloads(fetchFn, deps.storeUrl, deps.uiUrl, action, body);
			const answer = await r.json().catch(() => ({}));

			if (!r.ok) log(`firstrun: ${action} refused: ${answer.error || r.status}`);

			return r.ok ? { ok: true } : { ok: false, error: String(answer.error || `the store said ${r.status}`) };
		} catch (error) {
			log(`firstrun: ${action} failed: ${error.message}`);

			return { ok: false, error: 'Margin could not reach its background service. Try again in a moment.' };
		}
	}

	function trackModel(look) {
		if (!look.wantsModel) return;
		if (modelStartedAt === null) {
			modelStartedAt = now();
			ui.modelFailed = false;
			log('firstrun: starting the chat model');
			/** @type {() => unknown} */
			const start = modelEverStarted && deps.restartModel ? deps.restartModel : deps.startModel;

			modelEverStarted = true;
			ui.modelReason = '';
			// the control panel answers { ok: false, error } instead of throwing: either way the reason is kept and shown (a program that holds the model's port, say)
			const failed = (why) => { ui.modelReason = String(why); ui.modelFailed = true; log(`firstrun: the chat model did not start: ${why}`); };

			void (async () => {
				const answer = await start();

				if (typeof answer === 'object' && answer !== null && 'ok' in answer && answer.ok === false) failed('error' in answer && answer.error ? answer.error : 'it did not start');
			})().catch((error) => failed(error?.message || error));
		}
		ui.modelWaitedSeconds = Math.round((now() - modelStartedAt) / 1000);
		if (now() - modelStartedAt > modelTimeoutMs) ui.modelFailed = true;
	}

	/** Look at the store and this Mac again and act on what the machine says. */
	async function tick() {
		if (busy) return busy;
		busy = (async () => {
			if (!storeAsked) {
				storeAsked = true;
				await Promise.resolve(deps.startStore()).catch((error) => log(`firstrun: the store did not start: ${error?.message || error}`));
			}
			let store = await readStore();

			if (store && !choseAgain) {
				choseAgain = true;
				const answer = await send('choose-again', {});

				if (answer.ok) store = await readStore();
			}

			// a store that dies is brought back by the app's keeper (store-keeper.js: at most 3 restarts in 10 minutes, never while quitting), not from here
			if (!store) ui.launchResumed = false; // when it comes back its downloads are paused: carry on where they stopped
			ui.inApplications = deps.isInApplications ? deps.isInApplications() : true;
			ui.modelHealth = !change && (modelStartedAt !== null || (store && store.state === 'done')) ? await deps.modelHealth() : 'down'; // a chooser from Models never looks at (or starts) the chat model
			let look = describe({ probe: deps.probe(), store, ui });

			if (store && !ui.launchResumed) {
				ui.launchResumed = true; // only the first look after the app opened: quit and reopen mid-download carries on where it stopped
				if (look.autoResume) {
					await send('resume', {});
					store = await readStore();
				}
			}
			look = describe({ probe: deps.probe(), store, ui });
			trackModel(look);
			last = describe({ probe: deps.probe(), store, ui });
			if (last.screen === 'ready' && !readyFired) {
				readyFired = true;
				log('firstrun: the chat model answers; opening the chat');
				if (deps.onReady) await deps.onReady();
			}
		})().finally(() => { busy = null; });

		return busy;
	}

	async function state() {
		if (!last) await tick();

		return last;
	}

	/** Ask the store for the model on screen (the suggestion, or the one whose download failed), with its summary helper when one is offered. */
	function startWhatIsShown(look) {
		const id = look.data.chatId || look.data.id;

		if (change) return send('start', { id, use: false });

		return send('start', look.data.summaryId ? { id, summary: look.data.summaryId } : { id });
	}

	async function run(action, arg) {
		const look = await state();

		if (!look.actions.includes(action)) return { ok: false, error: 'That is not possible right now.' };
		let answer = { ok: true };

		switch (action) {
			case 'start':
				answer = await startWhatIsShown(look);
				Object.assign(ui, { picked: null, view: 'suggest', summaryAck: false, modelFailed: false });
				modelStartedAt = null;
				break;
			case 'resume': // a failed chat download is carried on by asking for it again (the store keeps the .part)
				answer = look.screen === 'failed' ? await startWhatIsShown(look) : await send('resume', { role: look.data.role });
				break;
			case 'pause': answer = await send('pause', { role: look.data.role }); break;
			case 'cancel': answer = await send('cancel', { deleteFile: true }); break;
			case 'skip': answer = await send('skip', {}); break;
			case 'pickFile': {
				const file = await deps.pickFile();

				if (!file) return { ok: true, canceled: true };
				answer = await send('use-file', { path: file });
				if (answer.ok) { Object.assign(ui, { picked: null, view: 'suggest', summaryAck: false, modelFailed: false }); modelStartedAt = null; } // the file is the model now: the list is done, the model starts (a replaced one is restarted)
				break;
			}
			case 'useModel': answer = deps.onUseModel ? await deps.onUseModel(look.data.id) : { ok: false, error: 'not allowed' }; break;
			case 'continue': ui.summaryAck = true; break;
			case 'tryAgain': modelStartedAt = null; ui.modelFailed = false; ui.modelReason = ''; break;
			case 'chooseAnother': case 'chooseSmaller': ui.view = 'choose'; break;
			case 'back': ui.view = 'suggest'; ui.picked = null; break;
			case 'pick': {
				const row = look.data.rows && look.data.rows.find((r) => r.id === arg && r.enabled);

				if (!row) return { ok: false, error: 'That model is not available on this Mac.' };
				ui.picked = row.id;
				ui.view = 'suggest';
				break;
			}
			case 'openLog': if (deps.openLog) deps.openLog(); break;
			case 'moveToApplications': if (deps.moveToApplications) deps.moveToApplications(); break;
			default: break; // checkAgain: the next look reads the Mac again
		}
		await tick();

		return answer;
	}

	return { tick, state, run };
}

module.exports = { createFirstRun };
