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
	// a crash in a test's own snippet must never open Electron's native "A JavaScript error occurred in the main process" dialog on
	// the person's screen: errors go to stderr (and MARGIN_TEST_LOG) only
	electron.dialog.showErrorBox = (title, content) => process.stderr.write(`[test-mode] error box suppressed: ${title}: ${content}\n`);
	process.on('uncaughtException', (error) => process.stderr.write(`[test-mode] uncaught exception: ${error && error.stack ? error.stack : error}\n`));
	app.focus = () => {};
	app.setAsDefaultProtocolClient = () => true; // never take over the person's margin:// handler from a test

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

		// whatever position the app asks for, the window stays off screen
		setPosition(_x, _y, _animate) {
			super.setPosition(OFF, OFF);
		}

		center() {}
	}

	// a notification never reaches the OS in a test: it is recorded (global.__testNotifications, and MARGIN_TEST_LOG as JSON lines), and a test
	// clicks it with .emit('click') / .emit('action'); MARGIN_TEST_AUTOCLICK=1 clicks each one after it is shown
	const { EventEmitter } = require('node:events');
	const log = (entry) => process.env.MARGIN_TEST_LOG && require('node:fs').appendFileSync(process.env.MARGIN_TEST_LOG, `${JSON.stringify(entry)}\n`);
	global.__testNotifications = [];
	global.__testOpened = [];

	class QuietNotification extends EventEmitter {
		static isSupported() {
			return true;
		}

		constructor(options = {}) {
			super();
			this.options = options;
		}

		show() {
			global.__testNotifications.push(this);
			log({ notification: { title: this.options.title, body: this.options.body } });
			setTimeout(() => this.emit('show'), 0);
			if (process.env.MARGIN_TEST_AUTOCLICK) setTimeout(() => this.emit('click'), 200);
		}

		close() {}
	}

	// margin:// links are never handed to the OS in a test (that would launch the person's real Margin): they are recorded
	const quietShell = new Proxy(electron.shell, { get: (target, key) => (key === 'openExternal' ? async (url) => { if (String(url).startsWith('margin://')) { global.__testOpened.push(url); log({ opened: url }); return; } return target.openExternal(url); } : target[key]) });
	const replaced = { BrowserWindow: QuietWindow, Notification: QuietNotification, shell: quietShell };
	const quiet = new Proxy(electron, { get: (target, key) => (key in replaced ? replaced[key] : target[key]) });
	// Module._load is not in Node's typings (it is the loader hook), so it is read and written through Reflect
	const load = Reflect.get(Module, '_load');

	Reflect.set(Module, '_load', function (request, ...rest) {
		return request === 'electron' ? quiet : load.call(this, request, ...rest);
	});
}

module.exports = { install, OFF };
