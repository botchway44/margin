'use strict';
// Driven by store/tests/evals/google_local_check.py: runs the REAL desktop sign-in code (controller + oauth) against a fake Google and a real store,
// with a scripted "browser" that opens the consent URL and follows Google's redirect back to the loopback server. Prints one JSON line.
const { createGoogleController } = require('../google/controller');

const { STORE_URL, FAKE_GOOGLE, BRIDGE_TOKEN } = process.env;
const controller = createGoogleController({
	storeUrl: STORE_URL,
	token: () => BRIDGE_TOKEN,
	authUrl: `${FAKE_GOOGLE}/auth`,
	openUrl: async (url) => {
		const response = await fetch(url); // the fake consent page redirects (302) to http://127.0.0.1:<port>/?code=...&state=...; fetch follows it

		if (!response.ok) throw new Error(`the scripted browser got ${response.status}`);
	}
});

controller.run('connect', { scopes: ['gmail', 'calendar', 'drive', 'contacts', 'tasks'] }).then((result) => {
	console.log(JSON.stringify(result));
	process.exit(result.ok ? 0 : 1);
});
