// The main-process side of first run: loads the first-run page, runs the driver on a timer, and answers the page's bridge calls.
// Only the first-run page may call it (the sender is checked by URL and window); the chat page has no `desktop.firstrun` at all (preload.js).
'use strict';

const path = require('node:path');
const { createFirstRun } = require('./driver');
const { probe } = require('./probe');
const { isFirstRunUrl, inApplications } = require('./gate');

const ACTIONS = ['start', 'pause', 'resume', 'cancel', 'skip', 'pickFile', 'checkAgain'];
const MOVES = ['continue', 'tryAgain', 'chooseAnother', 'chooseSmaller', 'back', 'pick', 'openLog', 'moveToApplications', 'useModel'];
const TICK_MS = 1500;

/**
 * startFirstRun({ mode?, onUseModel?, chooseAgain?, canLeave?, onLeave?, probe?, restartModel?, win, dataDir, storeUrl, uiUrl, keepStore, keepModel, dialog, app, packaged, openLog, onReady, log, modelTimeoutMs })
 * keepStore()/keepModel(): start that service alone (ONLY=store / ONLY=model run.sh). onReady(): the chat model answers; main opens the chat.
 * Returns { handle(event, action, arg), stop() }.
 */
async function startFirstRun(deps) {
	const { win } = deps;
	const driver = createFirstRun({
		mode: deps.mode === 'change' ? 'change' : 'firstrun',
		onUseModel: deps.onUseModel,
		chooseAgain: deps.chooseAgain === true,
		storeUrl: deps.storeUrl,
		uiUrl: deps.uiUrl,
		probe: deps.probe || (() => probe(deps.dataDir)),
		startStore: deps.keepStore,
		startModel: deps.keepModel,
		restartModel: deps.restartModel,
		modelHealth: async () => {
			try {
				const r = await fetch(`${deps.uiUrl}/health`, { signal: AbortSignal.timeout(2000) });

				return r.ok ? 'up' : 'alive';
			} catch (error) {
				return error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'alive' : 'down';
			}
		},
		// a copy running from a disk image or the Downloads folder is translocated and read-only: it must be moved first (packaged macOS only)
		isInApplications: () => inApplications({ packaged: deps.packaged, platform: process.platform, env: process.env, app: deps.app }),
		moveToApplications: () => deps.app.moveToApplicationsFolder(),
		pickFile: async () => {
			const r = await deps.dialog.showOpenDialog(win, { title: 'Choose a model file', properties: ['openFile'], filters: [{ name: 'Model file', extensions: ['gguf'] }] });

			return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
		},
		openLog: deps.openLog,
		onReady: async () => { stop(); await deps.onReady(); },
		log: deps.log,
		modelTimeoutMs: deps.modelTimeoutMs
	});
	let timer = null;

	let stopped = false;

	function stop() {
		stopped = true; // a stopped handle answers nothing: the page that is loading now belongs to the newer one
		if (timer) clearInterval(timer);
		timer = null;
	}

	await win.loadFile(path.join(__dirname, 'firstrun.html'));
	void driver.tick();
	timer = setInterval(() => void driver.tick().catch((error) => deps.log(`firstrun: ${error.message}`)), TICK_MS);

	return {
		stop,
		/** state, or one of the person's clicks. Anything that is not the first-run page in the app's window is refused. */
		async handle(event, action, arg) {
			if (stopped || win.isDestroyed() || event.sender !== win.webContents || !isFirstRunUrl(event.sender.getURL())) return null;
			if (action === 'state') return driver.state();
			if (action === 'canLeave') return deps.canLeave === true && typeof deps.onLeave === 'function'; // only a chooser opened from the chat has a way back to it
			if (action === 'leave' || action === 'notNow') { // "Not now" on a model that is ready is the same way out as "Back to Margin"
				if (deps.canLeave !== true || typeof deps.onLeave !== 'function') return { ok: false, error: 'not allowed' };
				stop();
				await deps.onLeave();

				return { ok: true };
			}
			if (!ACTIONS.includes(action) && !MOVES.includes(action)) return { ok: false, error: 'not allowed' };

			return driver.run(action, typeof arg === 'string' ? arg : undefined);
		}
	};
}

module.exports = { startFirstRun, ACTIONS, MOVES };
