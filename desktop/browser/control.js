'use strict';
// What the model can do in the app browser beyond click and type (C-389): key combinations, pop-up dialogs, waiting, and handing a file to a file box.
// Pure helpers and small Electron calls only; the checks that keep a call on the approved site stay in controller.js and host-guard.js.

// The names the model uses -> the key names Electron's sendInputEvent takes
const KEYS = { arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', escape: 'Esc', esc: 'Esc', return: 'Enter', enter: 'Enter', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', space: 'Space', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown' };
const MODIFIERS = { alt: 'alt', cmd: 'meta', command: 'meta', control: 'control', ctrl: 'control', meta: 'meta', option: 'alt', shift: 'shift', super: 'meta' };
const MAX_WAIT_MS = 15_000;

/**
 * One key or a combination ("Enter", "Control+A", "Meta+Shift+T") as { code, modifiers, text }. Copy, cut and paste are refused (they would read or
 * fill the person's own clipboard), and so are quit and close-window. Throws a sentence the model can read.
 */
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
	const command = modifiers.includes('control') || modifiers.includes('meta');
	const letter = code.length === 1 ? code.toLowerCase() : '';

	if (command && ['c', 'v', 'x'].includes(letter)) throw new Error(`${name} is refused: copy, cut and paste would read or change the person's own clipboard`);
	if (command && ['q', 'w'].includes(letter)) throw new Error(`${name} is refused: it would quit or close the app`);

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

/**
 * Answers the pop-up dialogs (alert, confirm, prompt, leave-this-page) a page opens while an agent action runs, so the page never hangs until the
 * action times out. They are dismissed unless the call said "accept". Uses the debugger only for the length of the action: the person's own dialogs
 * are never touched. `stop()` returns what was seen: [{ type, message }]. The text is the page's own words (untrusted).
 */
async function answerDialogs(wc, answer) {
	const seen = [];
	const dbg = wc.debugger;
	let ours = false;

	try {
		if (!dbg.isAttached()) {
			dbg.attach('1.3');
			ours = true;
		}
		await dbg.sendCommand('Page.enable');
	} catch {
		return { stop: () => seen }; // DevTools has the page: nothing can be answered, as before
	}
	const onMessage = (_event, method, params) => {
		if (method !== 'Page.javascriptDialogOpening') return;
		seen.push({ type: String(params.type), message: String(params.message ?? '').slice(0, 500) });
		dbg.sendCommand('Page.handleJavaScriptDialog', { accept: answer === 'accept' }).catch(() => {});
	};

	dbg.on('message', onMessage);

	return {
		stop: () => {
			dbg.removeListener('message', onMessage);
			if (ours) try { dbg.detach(); } catch { /* already gone */ }

			return seen;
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

module.exports = { KEYS, MAX_WAIT_MS, answerDialogs, attachFile, parseKey, sendKey, waitMs };
