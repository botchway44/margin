'use strict';
// browser-tabs.json: where the app keeps each chat's tab addresses between runs (C-386). The content is made by chat-tabs.js (addresses only, no query strings, no job tabs).
// Written atomically (a temp file in the same folder, then renamed over it), readable by this user only (0600), never logged, and read back defensively: a file that is
// too big, not a regular file or not readable is ignored, and chat-tabs.js ignores anything odd in it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_READ_BYTES = 1024 * 1024;

/** The saved text, or null (no file, a link, not a plain file, too big, unreadable). */
function readSaved(file) {
	try {
		const stat = fs.lstatSync(file);

		if (!stat.isFile() || stat.size > MAX_READ_BYTES) return null;

		return fs.readFileSync(file, 'utf8');
	} catch {
		return null;
	}
}

function writeSaved(file, text) {
	const temp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`; // unpredictable, and opened with wx below: never an existing file or link

	try {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx' });
		fs.chmodSync(temp, 0o600);
		fs.renameSync(temp, file);
	} catch {
		try { fs.rmSync(temp, { force: true }); } catch { /* gone */ }
	}
}

/** `touch()` says something changed: the file is written once, `delayMs` later, and only when its content is not what is already there. `flush()` writes now. */
function createSaver({ file, build, delayMs = 1000 }) {
	let timer = null;
	let last = null;
	let disposed = false;

	const flush = () => {
		clearTimeout(timer);
		timer = null;
		if (disposed) return;
		const text = JSON.stringify(build());

		if (text === last) return;
		last = text;
		writeSaved(file, text);
	};

	return {
		touch() {
			if (timer || disposed) return;
			timer = setTimeout(flush, delayMs);
			timer.unref?.();
		},
		flush,
		/** At quit: writes only if a change is waiting (a controller that changed nothing never overwrites the file another one wrote). */
		settle() {
			if (timer) flush();
		},
		/** The controller is gone: a late change must not schedule a write (it would drop tabs that closed with it). */
		dispose() {
			disposed = true;
			clearTimeout(timer);
			timer = null;
		},
		/** What the file holds now, so an unchanged state is not written again. */
		seed(text) {
			last = text;
		}
	};
}

module.exports = { createSaver, readSaved, writeSaved };
