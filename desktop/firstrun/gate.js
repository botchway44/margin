// Two small pure decisions of first run (docs/plans/zero-setup-first-run.md section 4), kept out of main.js so they can be tested.
'use strict';

/**
 * Where the app goes at open. 'chat': a model answers already, or nothing is missing (an existing install opens exactly as before).
 * 'firstrun': the model file is missing (the app brings its own programs, so there is nothing else for a person to install).
 * The old "setup" page that listed brew, uv and a .gguf is gone (C-90 step 6): anything else that is missing is reported by the start itself.
 */
function startRoute({ modelUp, setup }) {
	if (modelUp || setup.ok) return 'chat';
	const missing = setup.items.filter((i) => !i.ok).map((i) => i.id);

	return missing.includes('model') ? 'firstrun' : 'chat';
}

/**
 * Is this app where macOS lets it set itself up? A development run, and anything that is not a packaged Mac app, always is. The packaged smoke
 * test cannot copy the app into /Applications, so a test run (MARGIN_TEST=1) may say MARGIN_IN_APPLICATIONS=1; the flag alone does nothing.
 */
function inApplications({ packaged, platform, env, app }) {
	if (!(packaged && platform === 'darwin')) return true;
	if (env.MARGIN_TEST === '1' && env.MARGIN_IN_APPLICATIONS === '1') return true;

	return app.isInApplicationsFolder();
}

/**
 * Should the check of the programs inside the app (the quarantine / blocked-helper check) run now? Not when this copy sits outside Applications and
 * first run is next: that person must meet "Move Margin to Applications first" before anything else (a copy opened from the disk image is read-only,
 * so a blocked page there can fix nothing).
 */
function shouldCheckHelpers({ route, inApplications: inApps }) {
	return !(route === 'firstrun' && !inApps);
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

module.exports = { startRoute, inApplications, shouldCheckHelpers, isFirstRunUrl, modelPortAnswer };
