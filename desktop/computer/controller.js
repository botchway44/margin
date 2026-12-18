// Computer control: the model operates apps on this Mac. The highest-risk feature in the project, so the rules live
// in the main process (policy.js), not in the chat page: the chat's own approval setting may be "everything", and
// none of it matters here.
//
// What happens to every action, in order:
//   1. the kill switch (Cmd+Shift+Esc, or the Computer menu) has not been pressed;
//   2. the pace is humane (RateLimiter), with a check-in after a long run;
//   3. the app is not on the never-list (Terminal, System Settings, password managers, this app...);
//   4. the person says yes when policy.js says so (first use of an app, typing, risky keys and buttons);
//   5. the person is not using the mouse or keyboard right now (then the model steps back);
//   6. the helper (Swift, its own app, its own macOS permissions) does it, and the model is told what happened;
//   7. the action is written to the run log (metadata only: what kind, which app, how long the text was, never the text).
const { createNotifier } = require('../notify');
const { BrowserWindow, Notification, app, dialog, globalShortcut, screen, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dataDir } = require('../datadir');
const { createHelper } = require('./helper-client');
const { RateLimiter, appDenied, approvalReason, riskyElement, toScreenPoint, DENIED_BUNDLES, DENIED_PREFIXES } = require('./policy');

// The helper used to be called this; macOS still lists it until the person removes it.
const OLD_HELPER_NAME = ['Llama', 'Computer'].join('');
const ALLOW_FILE = path.join(process.env.MARGIN_COMPUTER_DIR || dataDir(), 'computer.json');
const STORE_URL = process.env.LLAMA_STORE_URL || 'http://127.0.0.1:8124';
const SETTINGS = {
	accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
	screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
};
const KILL_KEY = 'Command+Shift+Escape';
const PERSON_ACTIVE_SECONDS = 1.5;
const INPUT = new Set(['click', 'type', 'press', 'scroll']);

function readAllowed() {
	try {
		const list = JSON.parse(fs.readFileSync(ALLOW_FILE, 'utf8')).allowedApps;

		return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
	} catch {
		return [];
	}
}

/** What a callback that is not given does: nothing. It is typed with what the real one is called with: a bare `() => {}` default is typed as taking no arguments, so tsc rejects every call that passes one. */
/** @type {(message: string) => void} */
const noLog = () => {};
/** @type {(stopped: boolean) => void} */
const noState = () => {};

function createComputerController({ parent = () => null, onLog = noLog, onStateChange = noState, helper = createHelper({ onLog, deny: DENIED_BUNDLES, denyPrefixes: DENIED_PREFIXES }) } = {}) {
	const state = { allowed: new Set(readAllowed()) };
	const limiter = new RateLimiter();
	let stopped = false;
	let overlay = null;
	let overlayTimer = null;
	const notifier = createNotifier({ Notification, app, parent, onLog });
	let lastTold = 0;
	let apps = [];
	const lastShot = new Map(); // pid -> where the last screenshot sat
	const lastTitles = new Map(); // pid -> the control names of the last snapshot (to know what a click is about to press)
	let confirmFn = defaultConfirm;

	// ---- the person's yes ----------------------------------------------------------------------------
	async function defaultConfirm({ reason, bundleId, canRemember }) {
		const main = parent();
		const buttons = canRemember ? ['Deny', 'Allow', 'Always allow this app'] : ['Deny', 'Allow'];
		const options = {
			type: 'warning', message: 'The model wants to control your Mac', detail: reason, buttons, defaultId: 0, cancelId: 0,
			noLink: true
		};
		const { response } = main && !main.isDestroyed() ? await dialog.showMessageBox(main, options) : await dialog.showMessageBox(options);

		return { allow: response >= 1, always: response === 2, bundleId };
	}

	// ---- the red border while the model is in control ------------------------------------------------
	function showOverlay() {
		clearTimeout(overlayTimer);
		overlayTimer = setTimeout(hideOverlay, 4000);
		if (overlay && !overlay.isDestroyed()) return;
		const { bounds } = screen.getPrimaryDisplay();

		overlay = new BrowserWindow({
			...bounds, transparent: true, frame: false, hasShadow: false, focusable: false, skipTaskbar: true, show: false,
			webPreferences: { sandbox: true, contextIsolation: true }
		});
		overlay.setAlwaysOnTop(true, 'screen-saver');
		overlay.setIgnoreMouseEvents(true);
		overlay.setContentProtection(true); // never appears in the screenshots the model takes
		overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
		overlay.loadFile(path.join(__dirname, 'overlay.html'));
		overlay.once('ready-to-show', () => overlay && !overlay.isDestroyed() && overlay.showInactive());
	}

	function hideOverlay() {
		clearTimeout(overlayTimer);
		if (overlay && !overlay.isDestroyed()) overlay.destroy();
		overlay = null;
	}

	function tell(message) {
		if (Date.now() - lastTold < 30_000) return;
		lastTold = Date.now();
		notifier.notify({ title: 'Computer control', body: message, bounce: true });
	}

	// ---- the kill switch -----------------------------------------------------------------------------
	function stop(reason = 'stopped by you') {
		const wasStopped = stopped;
		stopped = true;
		hideOverlay();
		helper.kill().catch(() => {}); // an action already under way (long typing) ends with the helper itself
		limiter.reset();
		onLog(`computer control ${reason}`);
		notifier.notify({ title: 'Computer control stopped', body: 'The model can no longer control your Mac until you allow it again (Computer menu).' });
		if (!wasStopped) onStateChange(true); // the menu shows "Allow Computer Control" from now on
	}

	function allowAgain() {
		const wasStopped = stopped;
		stopped = false;
		state.allowed = new Set(readAllowed()); // what was allowed "for now" is forgotten; the saved list stays
		if (!wasStopped) return;
		onLog('computer control allowed again');
		notifier.notify({ title: 'Computer control allowed', body: 'The model can use your Mac again, and will ask before it uses an app.' });
		onStateChange(false);
	}

	function registerShortcut() {
		try {
			if (!globalShortcut.isRegistered(KILL_KEY)) globalShortcut.register(KILL_KEY, () => stop('stopped with the shortcut'));
		} catch {
			/* a shortcut that cannot be registered must not stop the app */
		}
	}

	// ---- the audit trail -----------------------------------------------------------------------------
	function audit(kind, data) {
		onLog(`computer ${kind} ${JSON.stringify(data)}`);
		fetch(`${STORE_URL}/api/log`, {
			method: 'POST', headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: 'computer', convId: null, data: { action: kind, ...data } })
		}).catch(() => {});
	}

	// ---- finding the app a request is about ----------------------------------------------------------
	async function refreshApps() {
		const r = await helper.request('apps', {}, 10_000);

		apps = r.apps || [];

		return apps;
	}

	async function findApp(wanted) {
		const key = String(wanted || '').trim().toLowerCase();

		if (!key) return null;
		const match = () => apps.find((a) => a.bundleId.toLowerCase() === key || a.name.toLowerCase() === key) || apps.find((a) => a.name.toLowerCase().startsWith(key));

		return match() || (await refreshApps(), match()) || null;
	}

	function elementTitle(pid, ref) {
		return (lastTitles.get(pid) || [])[Number(ref) - 1] || '';
	}

	/** Every request to the helper after the person's yes goes through here: a Stop between the yes and the act wins. */
	function call(cmd, args, timeoutMs) {
		if (stopped) throw new Error('The person stopped computer control.');

		return helper.request(cmd, args, timeoutMs);
	}

	/**
	 * The person's own mouse or keyboard use is the one thing the model must never fight. Right after they clicked
	 * Allow they are of course "active": wait for that to pass (a few seconds at most) instead of refusing.
	 */
	async function personIsAway(justAsked) {
		const until = Date.now() + (justAsked ? 8000 : 0);

		for (;;) {
			const idle = (await call('status', {}, 10_000)).personIdleSeconds;

			if (typeof idle !== 'number' || idle >= PERSON_ACTIVE_SECONDS) return true;
			if (Date.now() >= until) return false;
			await new Promise((r) => setTimeout(r, 300));
		}
	}

	// ---- one action ----------------------------------------------------------------------------------
	async function run(action, args = {}) {
		const started = Date.now();

		try {
			const result = await perform(action, args);

			audit(action, { app: args.app || null, ok: result.ok === true, ms: Date.now() - started, ...(action === 'type' ? { chars: String(args.text || '').length } : {}) });

			return result;
		} catch (error) {
			audit(action, { app: args.app || null, ok: false, error: String(error.message || error).slice(0, 120) });

			return { ok: false, error: String(error.message || error).split('\n')[0].slice(0, 300) };
		}
	}

	async function perform(action, args) {
		if (action === 'status') {
			const r = await helper.request('status', {}, 10_000);

			return { ...r, stopped, helperApp: path.join(process.env.MARGIN_COMPUTER_DIR || dataDir(), 'Margin.app') };
		}
		if (action === 'permissions') {
			await helper.request('permissions', {}, 10_000);

			return { ok: true };
		}
		if (stopped) return { ok: false, error: 'The person stopped computer control. Do not try again: tell them, and wait for them to allow it.' };

		const status = await call('status', {}, 10_000);

		if (!status.accessibility) {
			tell('Computer control needs Accessibility permission. Open the Computer menu > Set Up Permissions.');

			return { ok: false, error: 'Margin Computer has no Accessibility permission yet. Ask the person to use the Computer menu > Set Up Permissions in the app, then try again.' };
		}

		const pace = limiter.next();

		if (pace.refuse) return { ok: false, error: pace.refuse };
		if (pace.checkIn) {
			const { allow } = await confirmFn({ reason: 'The model has taken 150 computer actions in a row. Let it continue?', bundleId: '*', canRemember: false });

			if (!allow) {
				stop('stopped at a check-in');

				return { ok: false, error: 'The person did not allow the model to continue.' };
			}
			limiter.checkedIn();
		}
		if (pace.wait) await new Promise((r) => setTimeout(r, pace.wait));

		if (action === 'apps') return { ok: true, apps: await refreshApps() };

		// which app is this about?
		let target = null;

		if (action === 'open') {
			const want = String(args.app || '');
			const known = await findApp(want);
			const bundleId = known ? known.bundleId : '';

			if (known && appDenied(known.bundleId)) return { ok: false, error: `The model may not operate ${known.name}.` };
			if (/^(terminal|system settings|system preferences|keychain access|script editor|automator|activity monitor|shortcuts)$/i.test(want)) return { ok: false, error: `The model may not operate ${want}.` };
			const reason = approvalReason('open', { appName: known ? known.name : want, bundleId: bundleId || `name:${want.toLowerCase()}` }, state);

			if (reason && !(await ask({ reason, bundleId: bundleId || `name:${want.toLowerCase()}`, canRemember: true }))) return { ok: false, error: 'The person did not allow that.' };
			showOverlay();
			const opened = await call('open', known ? { bundleId: known.bundleId } : { name: want }, 40_000);

			if (opened.ok) {
				state.allowed.add(opened.bundleId);
				await refreshApps();
			}

			return opened;
		}

		target = await findApp(args.app);
		if (!target) return { ok: false, error: `${args.app || 'that app'} is not running. Open it first with computer_open.` };
		if (appDenied(target.bundleId)) return { ok: false, error: `The model may not operate ${target.name}.` };

		const pid = target.pid;
		const byPoint = action === 'click' && (args.ref === undefined || args.ref === null);
		let point = null;
		let title = args.ref ? elementTitle(pid, args.ref) : '';

		if (byPoint) {
			const shot = lastShot.get(pid);

			if (!shot) return { ok: false, error: 'Take a screenshot first, then give x and y in the screenshot, or use a ref from a snapshot.' };
			point = toScreenPoint(Number(args.x), Number(args.y), shot);
			// what is REALLY under that point, and whose it is: a click by position must not skip the risky-button question
			const hit = await call('probe', point, 15_000);

			if (hit.found && hit.pid !== pid) return { ok: false, error: `That point belongs to another app (${hit.bundleId || 'unknown'}), not ${target.name}: nothing was clicked. Take a new screenshot.` };
			title = hit.found ? hit.title || '' : '';
		}

		const ctx = { appName: target.name, bundleId: target.bundleId, text: args.text, keys: args.keys, fullScreen: args.fullScreen === true, elementTitle: title };
		const reason = approvalReason(action, ctx, state);
		let asked = false;

		if (reason) {
			if (!(await ask({ reason, bundleId: target.bundleId, canRemember: !/^Type |^Press |^Click "/.test(reason) && !/whole screen/.test(reason) }))) return { ok: false, error: 'The person did not allow that.' };
			asked = true;
		}

		if (INPUT.has(action) && !(await personIsAway(asked))) {
			tell('The model stepped back: you are using the mouse or keyboard.');

			return { ok: false, error: 'The person is using the mouse or keyboard right now. Wait a few seconds and look again before acting.' };
		}
		showOverlay();

		if (action === 'snapshot') {
			const r = await call('snapshot', { pid }, 30_000);

			if (r.ok) lastTitles.set(pid, r.titles || []);

			return r;
		}
		if (action === 'screenshot') {
			const r = await call('screenshot', args.fullScreen === true ? { fullScreen: true } : { pid }, 30_000);

			if (r.ok) lastShot.set(pid, { windowX: r.windowX, windowY: r.windowY, scale: r.scale });

			return r;
		}
		if (action === 'click') {
			if (!byPoint) return call('click', { pid, ref: Number(args.ref), button: args.button, count: args.count }, 30_000);

			return call('click', { pid, ...point, button: args.button, count: args.count }, 30_000);
		}
		if (action === 'type') return call('type', { pid, text: String(args.text ?? ''), ref: args.ref, replace: args.replace === true }, 60_000);
		if (action === 'press') {
			const { parseKeys } = require('./policy');
			const parsed = parseKeys(args.keys);

			if (!parsed) return { ok: false, error: `could not read the keys "${args.keys}": use for example "cmd+c" or "enter"` };

			return call('press', { pid, key: parsed.key, mods: parsed.mods }, 30_000);
		}
		if (action === 'scroll') return call('scroll', { pid, lines: args.direction === 'up' ? 8 : -8 }, 30_000);

		return { ok: false, error: `unknown action ${action}` };
	}

	async function ask(request) {
		const answer = await confirmFn(request);

		if (!answer.allow) return false;
		if (answer.always && request.bundleId && !request.bundleId.startsWith('name:') && !appDenied(request.bundleId)) {
			const list = new Set(readAllowed());

			list.add(request.bundleId);
			fs.mkdirSync(path.dirname(ALLOW_FILE), { recursive: true });
			fs.writeFileSync(ALLOW_FILE, JSON.stringify({ allowedApps: [...list] }, null, 2), { mode: 0o600 });
		}
		if (request.bundleId) state.allowed.add(request.bundleId);

		return true;
	}

	// ---- the Computer menu ---------------------------------------------------------------------------
	const menu = {
		setUpPermissions: async () => {
			await helper.start();
			await helper.request('permissions', {}, 10_000).catch(() => {});
			const s = await helper.request('status', {}, 10_000).catch(() => ({}));
			const missing = [!s.accessibility && 'Accessibility', !s.screenRecording && 'Screen Recording'].filter(Boolean);
			const main = parent();
			const { response } = await dialog.showMessageBox(main && !main.isDestroyed() ? main : undefined, {
				type: 'info', message: missing.length ? `Margin Computer needs: ${missing.join(' and ')}` : 'Margin Computer has every permission it needs', noLink: true,
				detail: missing.length
					? 'macOS asks for these separately. Open each page below, press the plus button, press Cmd+Shift+G and type ~/.margin to find Margin.app (the small helper app in that folder, not the Margin app you open), add it and switch on "Margin", then use this menu item again. Screen Recording only takes effect after the helper restarts, which this app does by itself. If an older entry named "' + OLD_HELPER_NAME + '" is listed, select it and press the minus button to remove it: it is no longer used.'
					: 'The model can now see and operate apps you allow, one request at a time.',
				buttons: missing.length ? ['Close', ...missing.map((m) => `Open ${m} settings`)] : ['Close'], defaultId: missing.length ? 1 : 0, cancelId: 0
			});

			if (response >= 1) shell.openExternal(missing[response - 1] === 'Accessibility' ? SETTINGS.accessibility : SETTINGS.screen);
			if (missing.includes('Screen Recording') && s.screenRecording === false) await helper.stop();
		},
		stop: () => stop(),
		allowAgain,
		isStopped: () => stopped,
		allowedApps: () => [...state.allowed]
	};

	registerShortcut();

	return {
		run, menu, stop, allowAgain, isStopped: () => stopped,
		setConfirm: (fn) => (confirmFn = fn), // for the end-to-end test only (reached through global.__desktop)
		dispose: async () => {
			hideOverlay();
			globalShortcut.unregister(KILL_KEY);
			await helper.stop();
		}
	};
}

module.exports = { createComputerController };
