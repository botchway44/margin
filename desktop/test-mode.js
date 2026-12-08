'use strict';
// Test-only. main.js loads this FIRST when MARGIN_TEST_OFFSCREEN is set (the shared launcher, test/helpers/launch.mjs,
// is the only thing that sets it). It keeps every window the app makes OFF all displays and non-activating, so a test run
// never pops a window up on the person's screen or takes the focus from what they are doing:
//   - every BrowserWindow is created hidden, far off screen, and "show" / "focus" only ever show it WITHOUT activating the app
//   - no Dock icon, no Dock bounce (the app is an "accessory" app: it cannot become the frontmost app)
// The windows keep their real size, so layout and geometry checks stay valid. Nothing here runs in the shipped app.
const electron = require('electron');
const Module = require('node:module');

const OFF = -30000;

function install() {
	process.env.MARGIN_NO_NOTIFY = '1'; // a store started from this app only records its fallback notifications (store/src/chatstore/notify_guard.py)
	const { app, BrowserWindow } = electron;

	if (process.platform === 'darwin') {
		app.setActivationPolicy('accessory');
		app.dock?.hide();
		if (app.dock) app.dock.bounce = () => 0;
	}
	app.focus = () => {};

	class QuietWindow extends BrowserWindow {
		constructor(options = {}) {
			super({ ...options, show: false, x: OFF, y: OFF, enableLargerThanScreen: true });
			this.setPosition(OFF, OFF);
			// a window the app asked to show is "shown" (isVisible is true) but never activated, and stays where it is
			if (options.show !== false) this.showInactive();
		}

		show() {
			this.showInactive();
		}

		focus() {}

		setPosition() {
			super.setPosition(OFF, OFF);
		}

		center() {}
	}

	const quiet = new Proxy(electron, { get: (target, key) => (key === 'BrowserWindow' ? QuietWindow : target[key]) });
	const load = Module._load;

	Module._load = function (request, ...rest) {
		return request === 'electron' ? quiet : load.call(this, request, ...rest);
	};
}

module.exports = { install, OFF };
