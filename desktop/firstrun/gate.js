// Two small pure decisions of first run (docs/plans/zero-setup-first-run.md section 4), kept out of main.js so they can be tested.
'use strict';

/**
 * Where the app goes at open. 'chat': a model answers already, or nothing is missing (an existing install opens exactly as before).
 * 'firstrun': the ONLY thing missing is a model file (the person has nothing to install by hand: the runtime is in the app).
 * 'setup': something else is missing too (the old page that lists it).
 */
function startRoute({ modelUp, setup }) {
	if (modelUp || setup.ok) return 'chat';
	const missing = setup.items.filter((i) => !i.ok).map((i) => i.id);

	return missing.length === 1 && missing[0] === 'model' ? 'firstrun' : 'setup';
}

/** True for the first-run page's own file URL (and no other page): only that page gets the bridge. */
function isFirstRunUrl(href) {
	return /^file:\/\/[^?#]*\/firstrun\/firstrun\.html(?:[?#].*)?$/.test(String(href));
}

/**
 * What first run does about the chat model's port when the model is wanted. `here` is main.js's probe of the port: 'down' | 'up' | 'alive'.
 *   down   nothing listens: start it (`start()`, quietly)
 *   up     it answers: nothing to do
 *   alive  something listens but is not "ok": a model that is still LOADING (or slow) looks exactly like this, so if ANY listener is llama-server we keep
 *          waiting and touch nothing; only when EVERY listener is some other program do we say so (and leave it alone).
 * Returns undefined, or { ok: false, error } for the screen's reason.
 */
async function modelPortAnswer({ here, port, listeners, start }) {
	if (here === 'down') return start();
	if (here !== 'alive') return undefined;
	const { ok: models } = await listeners(port);

	if (models.length) return undefined;

	return { ok: false, error: `Something else is answering on the chat model's port (${port}), so Margin did not start the model there.` };
}

module.exports = { startRoute, isFirstRunUrl, modelPortAnswer };
