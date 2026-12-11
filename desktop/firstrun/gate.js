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

module.exports = { startRoute, isFirstRunUrl };
