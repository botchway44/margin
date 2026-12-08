'use strict';
// The app's entry (package.json "main"). Tests only: keep every window off screen and non-activating, and never notify for real (test-mode.js; the shared launcher sets the variable).
if (process.env.MARGIN_TEST_OFFSCREEN) require('./test-mode').install();

if (process.argv.includes('--notify-only')) {
	// the chat store runs this when the app is closed, so a notification still belongs to Margin: no window, no lock (notify-helper.js)
	require('./notify-helper').run(require('electron'));
} else {
	require('./main');
}
