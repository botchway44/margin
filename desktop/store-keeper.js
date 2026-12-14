'use strict';
// C-187: keeps one of the app's services running: the chat store (:8124) or the chat model (:8123). Both are their own
// detached processes, so either can be down when the app opens or die while it runs. One keeper per service:
//   ensure()  at open: start it if nothing answers on its port
//   tick()    every few seconds while the app runs: 3 hard failures in a row = one restart per failure episode,
//             at most 3 restarts per 10 minutes, then it says so once and stops trying (never a loop).
// probe() answers 'up' | 'alive' | 'down'. ONLY 'down' (connection refused: nothing listens on the port) counts as a failure.
// 'alive' is a server that answers but is not "ok" (a model that is LOADING answers 503) or that is slow (a long generation):
// never restarted. A port someone else holds also answers, so a second copy is never started on it.
// The start is the control panel's own (ONLY=store / ONLY=model run.sh); right after a start the keeper waits `graceMs`
// (the model takes minutes to load) before it counts failures again.

const FAILS_NEEDED = 3;
const MAX_RESTARTS = 3;
const WINDOW_MS = 10 * 60 * 1000;
const INTERVAL_MS = 3000;
// How long the CHAT MODEL's keeper waits after a start before it counts refused checks again. A model that is loading already answers 503 (that is 'alive',
// never a failure), so this only covers the moment before the port is bound. It must stay well under WINDOW_MS / MAX_RESTARTS: with the model's old 15 minutes
// "3 restarts in 10 minutes" could never happen and "will not start" never showed (C-333 review).
const MODEL_GRACE_MS = 90 * 1000;

function createServiceKeeper({ label, probe, start, wanted = () => true, log, onGiveUp = () => {}, now = Date.now, intervalMs = INTERVAL_MS, graceMs = 0 }) {
	let fails = 0;
	let episodeHandled = false;
	let gaveUp = false; // "said so once": it stays set while the episode flaps, so onGiveUp fires once
	let stoppedTrying = false; // what the page asks (gaveUp()): true from the give-up until the service answers again
	let starting = null;
	let startedAt = -Infinity;
	let timer = null;
	const restarts = [];

	function startOnce(reason) {
		if (starting) return starting;
		log(`${reason}: starting the ${label} (ONLY=${label === 'chat store' ? 'store' : 'model'} run.sh)`);
		startedAt = now();
		starting = Promise.resolve()
			.then(start)
			.then(() => true)
			.catch((error) => { log(`the ${label} did not start: ${error?.message || error}`); return false; })
			.finally(() => { starting = null; startedAt = now(); });
		return starting;
	}

	return {
		/** At open: true when it had to start the service (nothing was listening). */
		async ensure() {
			if ((await probe()) !== 'down') return false;
			await startOnce(`the ${label} is not running at open`);
			return true;
		},
		async tick() {
			if (starting || !wanted()) return;
			if ((await probe()) !== 'down') { fails = 0; episodeHandled = false; stoppedTrying = false; return; }
			if (now() - startedAt < graceMs) return; // just started: still loading
			fails++;
			if (fails < FAILS_NEEDED || episodeHandled) return;
			const t = now();
			while (restarts.length && t - restarts[0] > WINDOW_MS) restarts.shift();
			if (restarts.length < MAX_RESTARTS) { gaveUp = false; stoppedTrying = false; }
			if (restarts.length >= MAX_RESTARTS) {
				stoppedTrying = true;
				if (!gaveUp) { gaveUp = true; log(`the ${label} keeps stopping (${MAX_RESTARTS} restarts in 10 minutes): not restarting it again for now`); onGiveUp(); }
				return;
			}
			episodeHandled = true;
			restarts.push(t);
			log(`the ${label} stopped (${fails} refused checks in a row)`);
			await startOnce('watchdog');
			fails = 0;
			episodeHandled = false; // a start that worked ends the episode (it may die again at once); one that failed is retried after 3 more refused checks, both bounded by the cap
		},
		starting: () => starting !== null,
		/** true from the moment the watchdog stopped restarting until the service answers again (the page asks this before it says "will not start") */
		gaveUp: () => stoppedTrying,
		watching: () => timer !== null,
		watch() { if (!timer) { timer = setInterval(() => void this.tick(), intervalMs); timer.unref?.(); } },
		stop() { if (timer) clearInterval(timer); timer = null; }
	};
}

/**
 * "Will not start" is the watchdog's word and nobody else's: it gave up restarting AND the person still wants the service running (they did not press Stop).
 * The chat page asks this before it says "The chat model will not start" (C-333): the store's own retry countdown also runs for a model stopped on purpose.
 */
function watchdogGaveUp({ keeper, wanted, quitting = false }) {
	return Boolean(keeper && !quitting && wanted() && keeper.gaveUp());
}

module.exports = { MODEL_GRACE_MS, watchdogGaveUp, createServiceKeeper, FAILS_NEEDED, MAX_RESTARTS, WINDOW_MS };
