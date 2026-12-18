// What the app does at start when switch.json says `pending` (docs/plans/change-model.md 3.6): finish or undo the model change BEFORE the chat opens.
// -> null when there is nothing to say (nothing was pending, or it was finished or undone), or { title, detail } when it could NOT be: the caller then shows the failed view
// instead of the chat. The chat opens only on a settled record: with a pending one server.env still names the new model, every later switch is refused and the model
// would be started with the wrong settings.
'use strict';

const WORDS = 'Close Margin and open it again. If that does not help, open Systems > Chat model and check the setting.';

/**
 * deps: pendingOnDisk(), storeUp() -> Promise<boolean>, ensureStore() -> Promise, isPaired() -> boolean (the app's bridge has paired with the store),
 *       run(action, args) -> the services controller's run, sleep(ms), log(line), pairWaitMs, unpairedWindowMs
 */
/** @type {(message: string) => void} */
const noLog = () => {};

async function recoverAtStart({ pendingOnDisk, storeUp, ensureStore, isPaired, run, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = noLog, pairWaitMs = 30_000, unpairedWindowMs = 20_000 }) {
	try {
		if (!pendingOnDisk()) return null; // the normal start: nothing to recover, and the store is not started early
		if (!(await storeUp())) await ensureStore();
		// The store only accepts a switch from this app once the bridge has paired with it (a few seconds after the store is up): wait for that.
		for (let waited = 0; waited < pairWaitMs && !isPaired(); waited += 250) await sleep(250);
		// Still not paired: the store would refuse (403) for as long as it is asked, so ask only briefly; the failed view below says what to do.
		const answer = await run('recover-switch', isPaired() ? {} : { rollbackWindowMs: unpairedWindowMs });

		if (answer?.pending) log(`model switch: recovery ${answer.ok ? (answer.committed ? 'finished it' : 'rolled it back') : 'could not settle it'}`);
		if (answer?.pending && !answer.ok) return { title: 'The model change is not finished', detail: `${answer.error || 'Margin could not finish changing the model.'} ${WORDS}` };

		return null;
	} catch (error) {
		log(`model switch: recovery failed: ${error?.message || error}`);

		return { title: 'The model change is not finished', detail: `Margin could not finish changing the model. ${WORDS}` };
	}
}

module.exports = { recoverAtStart };
