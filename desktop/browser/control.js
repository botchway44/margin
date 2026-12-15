'use strict';
const fs = require('node:fs');
const path = require('node:path');
// What the model can do in the app browser beyond click and type (C-389): key combinations, pop-up dialogs, waiting, and handing a file to a file box.
// Pure helpers and small Electron calls only; the checks that keep a call on the approved site stay in controller.js and host-guard.js.

// The names the model uses -> the key names Electron's sendInputEvent takes
const KEYS = { arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', escape: 'Esc', esc: 'Esc', return: 'Enter', enter: 'Enter', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', space: 'Space', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown' };
const MODIFIERS = { alt: 'alt', cmd: 'meta', command: 'meta', control: 'control', ctrl: 'control', meta: 'meta', option: 'alt', shift: 'shift', super: 'meta' };
const MAX_WAIT_MS = 15_000;

// What a combination may be. An ALLOW-list: anything the person's Mac or the app itself would treat as a command (copy, paste, quit, close, new tab, "Take over" on Cmd+Shift+T, the
// address bar, Hide, Minimize, DevTools, reload...) is refused because it is not named here, so a command added to the app later is refused too.
const ARROWS = new Set(['Up', 'Down', 'Left', 'Right']);
const MOVES = new Set([...ARROWS, 'Home', 'End']);
const EDITS = new Set(['Backspace', 'Delete', 'Enter']);

/** The reason a combination is refused, or null when it is allowed. `mods` are the names of `modifiers` (control, meta, alt, shift); `code` is the key's name as parseKey gives it. */
function refusedCombination(mods, code, shown) {
	if (mods.length === 0) return null;
	const command = mods.includes('control') || mods.includes('meta');
	const alt = mods.includes('alt');
	const shift = mods.includes('shift');
	const letter = code.length === 1 ? code.toLowerCase() : '';
	const no = (why) => `${shown} is refused: ${why}. Allowed: Shift with any key (not Delete), Control or Meta with A, Z, Y, Shift+Z, the arrows, Home, End, Backspace, Delete or Enter, Alt with the arrows`;

	if (/^F\d{1,2}$/.test(code)) return no('a function key with a modifier is a command of the app or the Mac');
	if (mods.includes('control') && mods.includes('meta')) return no('Control and Meta together');
	if (command && alt) return no('Alt with Control or Meta');
	if (command) {
		if (shift) return letter === 'z' || MOVES.has(code) ? null : no('it would run a command of the app or the Mac');
		if (['a', 'z', 'y'].includes(letter) || MOVES.has(code) || EDITS.has(code)) return null;

		return no('it would run a command of the app or the Mac (copy, cut and paste would read or change the person\'s own clipboard)');
	}
	if (alt) return ARROWS.has(code) || (shift && MOVES.has(code)) ? null : no('Alt works with the arrows only');

	return code === 'Delete' ? no('Shift+Delete cuts to the person\'s clipboard') : null; // Shift alone: any other key
}

/** One key or a combination ("Enter", "Control+A", "Shift+Tab") as { code, modifiers, text }. Throws a sentence the model can read. */
function parseKey(raw) {
	const name = String(raw ?? '').trim();

	if (!name) throw new Error('no key was given');
	const parts = name === '+' ? ['+'] : name.split('+').map((p) => p.trim());
	const last = parts.pop();
	const modifiers = [];

	for (const part of parts) {
		const m = MODIFIERS[part.toLowerCase()];

		if (!m) throw new Error(`unknown key "${part}" in "${name}"`);
		if (!modifiers.includes(m)) modifiers.push(m);
	}
	const code = KEYS[String(last).toLowerCase()] ?? (String(last).length === 1 ? last : /^f\d{1,2}$/i.test(last) ? String(last).toUpperCase() : null);

	if (!code) throw new Error(`unknown key "${last}"`);
	const refused = refusedCombination(modifiers, code, name);

	if (refused) throw new Error(refused);
	const command = modifiers.includes('control') || modifiers.includes('meta');

	return { code, modifiers, text: command ? '' : code === 'Enter' ? '\r' : code === 'Space' ? ' ' : code.length === 1 ? (modifiers.includes('shift') ? code.toUpperCase() : code) : '' };
}

/** Sends one parsed key to a page. */
function sendKey(wc, parsed) {
	const base = parsed.modifiers.length ? { modifiers: parsed.modifiers } : {};

	wc.sendInputEvent({ type: 'keyDown', keyCode: parsed.code, ...base });
	if (parsed.text) wc.sendInputEvent({ type: 'char', keyCode: parsed.text, ...base });
	wc.sendInputEvent({ type: 'keyUp', keyCode: parsed.code, ...base });
}

/** How long to wait: a whole number of milliseconds, at least 100 and at most MAX_WAIT_MS (default 5000). */
function waitMs(raw) {
	const n = Math.round(Number(raw));

	return Number.isFinite(n) ? Math.max(100, Math.min(MAX_WAIT_MS, n)) : 5000;
}

const guards = new WeakMap(); // webContents -> the one debugger session that answers its dialogs, shared by every call on that page
const MAX_DIALOGS = 10; // dialogs listed in one answer; a page running `for (;;) alert(x)` is answered the same way but the answer stays short
const ACTIVE_MS = 75_000; // how long the page-side shim stays armed while a call runs (a call is cut off at 60 s): it expires by itself if nobody disarms it
const oneLine = (text) => String(text ?? '').replace(/\r\n|\r|\n|\u2028|\u2029/g, '\\n').slice(0, 500);

// A dialog answered through the debugger (Page.handleJavaScriptDialog) unblocks the page, but Electron's NATIVE sheet ("hello from the page" with a blue OK) stays on the person's screen
// until they click it, even after the tab closes (measured: the app's window count goes up by two and never comes back; Electron's dialog manager cannot cancel a sheet). So while the guard
// is armed, alert, confirm and prompt never reach the native layer at all: this shim, put into the page, answers them in the page itself (dismiss: undefined / false / null; accept:
// true / the default text) and keeps what they said. It is armed only while a call runs and for the linger after it (`until`, a clock time: it expires by itself), and a page that asks later
// gets its own native dialog as always. "Leave this page?" (beforeunload) cannot be answered in the page: it still goes through the debugger.
const SHIM = `(function () {
	var K = '__margin_dialogs';
	if (!window[K]) {
		var st = { until: 0, accept: false, log: [], more: 0 };
		var real = { alert: window.alert, confirm: window.confirm, prompt: window.prompt };
		var on = function () { return Date.now() < st.until; };
		var note = function (type, text) { if (st.log.length < ${MAX_DIALOGS}) st.log.push({ type: type, message: String(text === undefined ? '' : text).slice(0, 500) }); else st.more += 1; };

		Object.defineProperty(window, K, { value: st, enumerable: false, configurable: true });
		window.alert = function alert(text) { if (!on()) return real.alert.apply(window, arguments); note('alert', text); };
		window.confirm = function confirm(text) { if (!on()) return real.confirm.apply(window, arguments); note('confirm', text); return st.accept; };
		window.prompt = function prompt(text, dflt) { if (!on()) return real.prompt.apply(window, arguments); note('prompt', text); return st.accept ? (dflt === undefined ? '' : String(dflt)) : null; };
	}
})()`;
const DRAIN = `(function () { var s = window.__margin_dialogs; if (!s) return ''; var out = JSON.stringify({ log: s.log.splice(0), more: s.more }); s.more = 0; return out; })()`;

/** Stops answering a page's dialogs NOW: the linger timers are cleared, the shim disarmed, the listener removed, the debugger let go. Used when the person takes over, the tab closes or leaves the site, and on dispose. */
function endDialogGuard(wc) {
	const g = guards.get(wc);

	if (g) g.end();
}

/**
 * Answers the pop-up dialogs (alert, confirm, prompt, leave-this-page) a page opens while an agent action runs, so the page never hangs until the action times out. They are
 * dismissed unless the call said "accept"; "leave this page?" is never accepted. `collect()` (await it before `stop()`) brings in what the page's shim kept; `stop()` returns what was seen
 * during the call: [{ type, message }] (the page's own words, untrusted; at most MAX_DIALOGS, then one line saying how many more). `failed` is set when the dialogs could not be watched
 * (the debugger would not attach), so the answer can say so.
 *
 * A dialog can open a moment AFTER the call that caused it has answered (a slow page, a timer): with `linger` the shim stays armed and the listener on for that many ms after `stop()`,
 * still dismissing; what a late dialog said is handed to `onLate` at the next call. It ENDS EARLY (endDialogGuard) when the person takes over, the tab closes or moves to another site, when the
 * person clicks or types in the page, and when another feature takes the debugger away (the next call attaches again). After the linger the page gets its own dialogs again: the person's own
 * dialogs are never touched. Calls that start together, or inside another's linger, share one session.
 */
async function answerDialogs(wc, answer, { linger = 0, onLate = null } = {}) {
	const me = { active: true, answer, more: 0, onLate, seen: [], timer: null };
	let g = guards.get(wc);

	if (!g) {
		g = { dbg: wc.debugger, ended: false, ours: false, shimId: null, users: new Set() };
		const state = g;
		const person = (_event, input) => { // the person clicked or typed in the page: while only a linger is left, the page is theirs
			if (![...state.users].some((u) => u.active) && (input?.type === 'mouseDown' || input?.type === 'keyDown')) state.end();
		};

		state.onMessage = (_event, method, params) => {
			if (method !== 'Page.javascriptDialogOpening') return;
			const users = [...state.users];
			const who = users.reverse().find((u) => u.active) ?? users[0]; // the call that is running now, else one that is lingering
			const seen = { type: String(params.type), message: oneLine(params.message) };

			if (who?.active) {
				if (who.seen.length < MAX_DIALOGS) who.seen.push(seen);
				else who.more += 1;
			} else who?.onLate?.(seen);
			// "Leave this page?" is never accepted: the person's unsaved work would be thrown away without them. It stays, and the call says so.
			state.dbg.sendCommand('Page.handleJavaScriptDialog', { accept: who?.answer === 'accept' && who.active && params.type !== 'beforeunload' }).catch(() => {});
		};
		// puts the shim into the page now and into every page it goes to, armed until `until` (a clock time; 0 disarms), answering `accept`
		state.arm = async (until, accept) => {
			const source = `${SHIM}; window.__margin_dialogs.until = ${Number(until) || 0}; window.__margin_dialogs.accept = ${accept === true};`;

			try {
				if (state.shimId) await state.dbg.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: state.shimId });
				state.shimId = null;
				if (until > 0) state.shimId = (await state.dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { runImmediately: true, source }))?.identifier ?? null;
				else await state.dbg.sendCommand('Runtime.evaluate', { expression: 'window.__margin_dialogs && (window.__margin_dialogs.until = 0)' });
			} catch { /* the debugger path (above) still answers what the shim cannot */ }
		};
		// what the page's shim kept since the last time: { log: [{ type, message }], more }
		state.drain = async () => {
			try {
				const value = (await state.dbg.sendCommand('Runtime.evaluate', { expression: DRAIN, returnByValue: true }))?.result?.value;

				return value ? JSON.parse(value) : { log: [], more: 0 };
			} catch {
				return { log: [], more: 0 };
			}
		};
		state.onDetach = () => { state.lost = true; state.end(); }; // the debugger is already gone: nothing to disarm through, nothing to detach
		state.end = () => {
			if (state.ended) return;
			state.ended = true;
			for (const u of state.users) clearTimeout(u.timer);
			state.users.clear();
			state.dbg.removeListener('message', state.onMessage);
			state.dbg.removeListener('detach', state.onDetach);
			if (typeof wc.removeListener === 'function') { wc.removeListener('before-mouse-event', person); wc.removeListener('before-input-event', person); }
			if (guards.get(wc) === state) guards.delete(wc);
			// disarm the page's shim, then let the debugger go (the disarm needs it; the shim also expires by its own clock if this never gets through)
			const finish = () => {
				const newer = guards.get(wc); // a call that came in meanwhile made a new guard that found the debugger attached: it takes over holding it

				if (newer) newer.ours = newer.ours || state.ours;
				else if (state.ours && !state.lost) try { state.dbg.detach(); } catch { /* already gone */ }
			};

			state.arm(0, false).then(finish, finish);
		};
		guards.set(wc, state); // registered BEFORE the debugger is attached: a second call at the same moment finds it and waits for the same `ready`
		state.ready = (async () => {
			for (let attempt = 0; attempt < 2; attempt++) { // one more try: the debugger can be busy for a moment
				try {
					if (!state.dbg.isAttached()) {
						state.dbg.attach('1.3');
						state.ours = true;
					}
					await state.dbg.sendCommand('Page.enable');
					state.dbg.on('message', state.onMessage);
					state.dbg.on('detach', state.onDetach); // another feature (Mark up, an upload, DevTools) took the debugger: this guard is dead, the next call makes a new one
					if (typeof wc.on === 'function') { wc.on('before-mouse-event', person); wc.on('before-input-event', person); }

					return true;
				} catch {
					if (state.ours) try { state.dbg.detach(); } catch { /* already gone */ }
					state.ours = false;
				}
			}

			return false;
		})();
	}
	const guard = g;

	guard.users.add(me);
	if (!(await guard.ready)) {
		guard.users.delete(me);
		guard.end();

		return { failed: true, stop: () => me.seen }; // DevTools has the page: nothing can be answered
	}
	if (guard.ended) return { failed: false, stop: () => me.seen, collect: async () => {} }; // ended while this call waited (the person took over): nothing to answer
	await guard.arm(Date.now() + ACTIVE_MS, answer === 'accept');
	const kept = await guard.drain(); // what the page's shim kept since an earlier call (a late dialog): told as late

	for (const d of kept.log) me.onLate?.({ message: oneLine(d.message), type: String(d.type) });
	if (kept.more) me.onLate?.({ message: `${kept.more} more dialogs opened later and were answered the same way`, type: 'more' });
	const done = () => (me.more ? [...me.seen, { message: `${me.more} more dialogs opened and were answered the same way`, type: 'more' }] : me.seen);

	return {
		failed: false,
		// what the shim kept DURING this call (await this before stop())
		collect: async () => {
			if (guard.ended || !me.active) return;
			const now = await guard.drain();

			for (const d of now.log) {
				if (me.seen.length < MAX_DIALOGS) me.seen.push({ message: oneLine(d.message), type: String(d.type) });
				else me.more += 1;
			}
			me.more += now.more;
		},
		stop: () => {
			if (!me.active) return done();
			me.active = false;
			const lastActive = ![...guard.users].some((u) => u !== me && u.active);

			if (linger > 0 && !guard.ended) {
				if (lastActive) void guard.arm(Date.now() + linger, false); // the page keeps answering for the linger, then it is the person's again
				me.timer = setTimeout(() => { guard.users.delete(me); if (guard.users.size === 0) guard.end(); }, linger);
				if (typeof me.timer.unref === 'function') me.timer.unref();
			} else {
				guard.users.delete(me);
				if (guard.users.size === 0) guard.end();
			}

			return done();
		}
	};
}

/**
 * Runs one agent action under the dialog guard: `open(answer)` starts it (answerDialogs, with the tab's linger and late buffer), `earlier()` hands back the dialogs that opened
 * after an earlier call had answered, and `work()` is the action. The reply gets what the page opened meanwhile as `dialogs` (and `dialogsNotWatched` when the guard could not attach).
 * The guard is stopped (its linger starts) even when the action throws.
 */
async function guarded(wc, { answer, earlier, open }, work) {
	const answering = await open(answer);
	const before = earlier();
	let reply;
	let seen = [];

	try {
		reply = await work();
		await answering.collect?.();
	} finally {
		seen = answering.stop();
	}
	const all = [...before, ...seen];

	return all.length || answering.failed ? { ...reply, ...(answering.failed ? { dialogsNotWatched: true } : {}), ...(all.length ? { dialogs: all } : {}) } : reply;
}

/** Hands a file to the file box element `ref` (the debugger, so the page's own picker never opens). The caller has checked the file and the box. */
async function attachFile(wc, ref, file) {
	const dbg = wc.debugger;
	let ours = false;

	if (!dbg.isAttached()) {
		dbg.attach('1.3');
		ours = true;
	}
	try {
		const { root } = await dbg.sendCommand('DOM.getDocument', { depth: 0 });
		const { nodeId } = await dbg.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: `[data-agent-ref="${Number(ref) || 0}"]` });

		if (!nodeId) throw new Error(`there is no element ${ref} on this page: take a new snapshot`);
		await dbg.sendCommand('DOM.setFileInputFiles', { files: [file], nodeId });
	} finally {
		if (ours) try { dbg.detach(); } catch { /* already gone */ }
	}
}

const COPY_KEEP_MS = 10 * 60_000;

/** Removes the private copies older than ten minutes (the page reads a file some time after it was attached, so a copy is not removed at once). */
function sweepCopies(root, now = Date.now()) {
	let names = [];

	try { names = fs.readdirSync(root); } catch { return; }
	for (const name of names) {
		const dir = path.join(root, name);

		try {
			if (now - fs.statSync(dir).mtimeMs > COPY_KEEP_MS) fs.rmSync(dir, { force: true, recursive: true });
		} catch { /* gone already */ }
	}
}

/**
 * What the page is given is a private, read-only copy made from the file opened WITHOUT following links, after the inode, size and link count are checked on the open file itself:
 * the store's check and the attach cannot be raced by swapping the file for a link in between, because the page never sees the original. `file` is { path, ino, size } from the store.
 * `root` is a folder only this app uses. Throws a sentence the model can read; returns the copy's path.
 */
function privateCopy(file, root) {
	let fd;

	try {
		// NONBLOCK: never wait on a pipe or a device put in the file's place (the fstat below refuses it)
		fd = fs.openSync(file.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
	} catch {
		throw new Error('that file changed since it was checked: nothing was attached');
	}
	try {
		const info = fs.fstatSync(fd);

		if (!info.isFile() || info.ino !== file.ino || info.size !== file.size || info.nlink > 1) throw new Error('that file changed since it was checked: nothing was attached');
		fs.mkdirSync(root, { mode: 0o700, recursive: true });
		sweepCopies(root);
		const dir = fs.mkdtempSync(path.join(root, 'u-'));
		const copy = path.join(dir, path.basename(file.path));

		fs.writeFileSync(copy, fs.readFileSync(fd), { mode: 0o400 });

		return copy;
	} finally {
		fs.closeSync(fd);
	}
}

module.exports = { DRAIN, KEYS, MAX_DIALOGS, SHIM, MAX_WAIT_MS, answerDialogs, attachFile, endDialogGuard, guarded, parseKey, privateCopy, sendKey, sweepCopies, waitMs };
