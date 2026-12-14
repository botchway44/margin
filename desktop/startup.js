// What the app shows while it starts the model and the chat store (the "starting" page), and the one check that the programs inside the app
// can run at all. Pure where it can be, so node tests read every word. C-90 step 6, docs/plans/zero-setup-first-run.md sections 4 and 7.
'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const { bundledPaths } = require('./lib');

const SLOW_STORE_SECONDS = 15;

/**
 * The title and line of the starting page. model/store: 'up' (answers ok), 'alive' (answers but not ok: llama-server says 503 while it loads) or 'down'.
 * A returning person always starts with "Starting the model", with real seconds.
 */
function startStatus({ model, seconds, storeStarting = false, logs = 'the logs folder' }) {
	const waited = `${seconds} second${seconds === 1 ? '' : 's'} so far.`; // the same words as the first-run "starting" view (firstrun/copy.js)

	if (model !== 'up') {
		return {
			title: 'Starting the model',
			detail: model === 'alive' ? `Loading it into memory. This can take a minute. ${waited}` : `Getting it going. ${waited}`
		};
	}
	const slow = seconds >= SLOW_STORE_SECONDS;

	return {
		title: storeStarting ? 'Starting the chat store' : 'Waiting for the chat store',
		detail: slow ? `${waited} The chat store is taking longer than usual to start. Margin keeps trying; what it is doing is written in ${logs}.` : `${waited} This window opens the chat by itself.`
	};
}

/** The last non-empty line of a log text that the app did not write itself (those start with a timestamp), trimmed and capped: run.sh says why it stopped on its last line. */
function lastLine(text) {
	const lines = String(text || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^\d{4}-\d\d-\d\dT[\d:.]+Z /.test(l));

	return (lines[lines.length - 1] || '').slice(0, 200);
}

/**
 * The words of a start that failed, for the page that stays up with a Try again button (a failure is never replaced by "Starting the model").
 * kind: 'exited' (run.sh ended and nothing answers), 'timeout' (nothing answered in time) or 'cannot-start' (run.sh could not be launched).
 */
function failureText({ kind, code, last = '', seconds = 0, message = '', log }) {
	if (kind === 'timeout') return { title: 'The model did not start', detail: `Waited ${seconds} seconds. What happened is written in ${log}.` };
	if (kind === 'cannot-start') return { title: 'Could not start', detail: `${message} What happened is written in ${log}.` };

	return { title: 'The model server stopped', detail: `${last ? `It said: ${/[.!?]$/.test(last) ? last : `${last}.`} ` : ''}It ended with code ${code}. What happened is written in ${log}.` };
}

/** The store's /api/models/state says there is no model file at all (none was ever set up, or the chosen one is gone): the app goes straight to the chooser instead of waiting out the model's start. */
function needsChooser(body) {
	return typeof body === 'object' && body !== null && (body.state === 'no-model' || body.state === 'missing-file');
}

/** macOS stopped the program: the kernel killed it (an unsigned or quarantined program) or refused to run it. A crash, a bad exit or a slow start is not that. */
function isBlocked(result) {
	if (result.timedOut) return false;
	if (result.signal === 'SIGKILL') return true;

	return Boolean(result.error && (result.error.code === 'EPERM' || result.error.code === 'EACCES'));
}

/** Arguments for /usr/bin/xattr that remove macOS's "downloaded from the internet" flag from a folder and everything in it. */
const QUARANTINE_ARGS = (dir) => ['-dr', 'com.apple.quarantine', dir];

/** Run a program once, with a time limit. Never throws: { code, signal, error?, timedOut }. */
function runProgram(file, args, timeoutMs = 20000) {
	return new Promise((resolve) => {
		execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (error, _out, _err) => {
			if (!error) return resolve({ code: 0, signal: null });
			const failure = /** @type {NodeJS.ErrnoException & { killed?: boolean, signal?: string, code?: number | string }} */ (error);

			resolve({ code: typeof failure.code === 'number' ? failure.code : null, signal: failure.signal || null, error: typeof failure.code === 'string' ? failure : undefined, timedOut: Boolean(failure.killed && failure.signal === 'SIGTERM') });
		});
	});
}

/** xattr -dr com.apple.quarantine on `dir`: true when it ran. */
function removeQuarantine(dir) {
	return new Promise((resolve) => execFile('/usr/bin/xattr', QUARANTINE_ARGS(dir), { timeout: 60000 }, (error) => resolve(!error)));
}

/**
 * Run each program inside the app's runtime folder once (Python, then llama-server) on macOS. If macOS blocked one, remove the quarantine flag
 * from the runtime folder ONLY (once; the app itself was approved by the person) and run the blocked ones again. Returns
 * { ok: true, checked, fixed? } or { ok: false, helper, fixed: false } when a program is still blocked (the page tells the person what to do).
 */
async function checkHelpers({ runtime, platform = process.platform, run = runProgram, exists, removeQuarantine: unflag = removeQuarantine, log = /** @type {(line: string) => void} */ (() => {}) }) {
	if (platform !== 'darwin' || !runtime) return { ok: true, checked: [] };
	const where = bundledPaths(runtime);
	const helpers = [
		{ id: 'python', file: where.python, args: ['-I', '-B', '-c', 'pass'] },
		{ id: 'llama-server', file: where.llama, args: ['--version'] }
	].filter((h) => h.file && exists(h.file));
	const blockedOf = async (list) => {
		const out = [];

		for (const h of list) if (isBlocked(await run(h.file, h.args))) out.push(h);

		return out;
	};
	const checked = helpers.map((h) => h.id);

	if (!helpers.length) return { ok: true, checked };
	const first = await blockedOf(helpers);

	if (!first.length) return { ok: true, checked };
	log(`helpers blocked by macOS: ${first.map((h) => h.id).join(', ')}; removing the quarantine flag from ${path.basename(runtime)} only`);
	await unflag(runtime);
	const second = await blockedOf(first);

	if (!second.length) {
		log('the helpers run now');

		return { ok: true, checked, fixed: true };
	}
	log(`still blocked: ${second.map((h) => h.id).join(', ')}`);

	return { ok: false, helper: second[0].id, fixed: false };
}

/** Where the "Open Privacy & Security" button goes (System Settings, the page that lists a blocked program). Opened by the app, never by the page. */
const PRIVACY_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Security';

module.exports = { needsChooser, startStatus, lastLine, failureText, isBlocked, checkHelpers, runProgram, removeQuarantine, QUARANTINE_ARGS, PRIVACY_SETTINGS_URL };
