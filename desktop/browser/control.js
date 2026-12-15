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

/**
 * Answers the pop-up dialogs (alert, confirm, prompt, leave-this-page) a page opens while an agent action runs, so the page never hangs until the action times out. They are
 * dismissed unless the call said "accept"; "leave this page?" is never accepted. `stop()` returns what was seen during the call: [{ type, message }] (the page's own words, untrusted).
 *
 * A dialog can open a moment AFTER the call that caused it has answered (a slow page, a timer): with `linger` the listener stays on for that many ms after `stop()`, still
 * dismissing, and hands each late dialog to `onLate` so the next answer can tell the model. After that the debugger is let go, so the person's own dialogs are never touched.
 * Overlapping calls share one session (a call that starts inside another's linger keeps it alive).
 */
async function answerDialogs(wc, answer, { linger = 0, onLate = null } = {}) {
	const me = { active: true, answer, onLate, seen: [] };
	let g = guards.get(wc);

	if (!g) {
		g = { dbg: wc.debugger, ours: false, users: new Set(), onMessage: null };
		const state = g;

		try {
			if (!state.dbg.isAttached()) {
				state.dbg.attach('1.3');
				state.ours = true;
			}
			await state.dbg.sendCommand('Page.enable');
		} catch {
			if (state.ours) try { state.dbg.detach(); } catch { /* already gone */ } // attached, but Page.enable failed: never leave the debugger held

			return { stop: () => me.seen }; // DevTools has the page: nothing can be answered, as before
		}
		state.onMessage = (_event, method, params) => {
			if (method !== 'Page.javascriptDialogOpening') return;
			const users = [...state.users];
			const who = users.reverse().find((u) => u.active) ?? users[0]; // the call that is running now, else one that is lingering
			const seen = { type: String(params.type), message: String(params.message ?? '').slice(0, 500) };

			if (who?.active) who.seen.push(seen);
			else who?.onLate?.(seen);
			// "Leave this page?" is never accepted: the person's unsaved work would be thrown away without them. It stays, and the call says so.
			state.dbg.sendCommand('Page.handleJavaScriptDialog', { accept: who?.answer === 'accept' && who.active && params.type !== 'beforeunload' }).catch(() => {});
		};
		state.dbg.on('message', state.onMessage);
		guards.set(wc, state);
	}
	g.users.add(me);
	const guard = g;
	const release = () => {
		guard.users.delete(me);
		if (guard.users.size > 0) return;
		guard.dbg.removeListener('message', guard.onMessage);
		if (guard.ours) try { guard.dbg.detach(); } catch { /* already gone */ }
		if (guards.get(wc) === guard) guards.delete(wc);
	};

	return {
		stop: () => {
			if (!me.active) return me.seen;
			me.active = false;
			if (linger > 0) {
				const timer = setTimeout(release, linger);

				if (typeof timer.unref === 'function') timer.unref();
			} else release();

			return me.seen;
		}
	};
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

module.exports = { KEYS, MAX_WAIT_MS, answerDialogs, attachFile, parseKey, privateCopy, sendKey, sweepCopies, waitMs };
