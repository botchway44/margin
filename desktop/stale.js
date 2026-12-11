// A chat store that is OLDER than the app. The store is a separate process (run.sh starts it detached), so it
// survives Cmd+Q and can answer with code from before the app was updated. The store reports a build id in /health
// (store/src/chatstore/buildid.py); this works out the same id from the store source the app ships, and compares.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

/** The store's Python package inside the app (the folder the id is computed over). */
const STORE_SRC = (root) => path.join(root, 'store', 'src', 'chatstore');

/** 12 hex characters over every .py file under `root` (relative path, then bytes, in path order): the same as buildid.py. */
function sourceBuildId(root) {
	const files = [];
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);

			if (entry.isDirectory()) {
				if (entry.name !== '__pycache__') walk(full);
			} else if (entry.name.endsWith('.py')) files.push(full);
		}
	};

	walk(root);
	const rel = (f) => path.relative(root, f).split(path.sep).join('/');
	const hash = crypto.createHash('sha256');

	for (const file of files.sort((a, b) => Buffer.compare(Buffer.from(rel(a)), Buffer.from(rel(b))))) {
		hash.update(Buffer.concat([Buffer.from(rel(file)), Buffer.from([0]), fs.readFileSync(file), Buffer.from([0])]));
	}

	return hash.digest('hex').slice(0, 12);
}

/** The app's expected build id, or null when the store source is not there (nothing to compare with: never nag). */
function expectedBuildId(root) {
	try {
		return sourceBuildId(STORE_SRC(root));
	} catch {
		return null;
	}
}

/** 'ok' | 'stale' | 'down'. `health` is the parsed /health body, or null when the store did not answer. */
function decideBuild(expected, health) {
	if (!health) return 'down';
	if (!expected) return 'ok';

	return health.build === expected ? 'ok' : 'stale'; // no build at all: a store from before build ids existed
}

/** lsof by its full path (a minimal PATH, like a launch from Finder, has no /usr/sbin), the one on PATH when it is not there. */
const lsofPath = (exists = fs.existsSync) => (exists('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof');
const defaultPidsOn = (port) =>
	new Promise((resolve) => execFile(lsofPath(), ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN'], (error, stdout) => resolve(error ? [] : stdout.split('\n').map(Number).filter((n) => n > 0))));
const defaultCommandOf = (pid) => new Promise((resolve) => execFile('ps', ['-p', String(pid), '-o', 'command='], (error, stdout) => resolve(error ? '' : stdout.trim())));

/** The processes listening on `port` that really are the chat store (its command is `chatstore ... --port <port>`), and the others. Only the first list is ever stopped. */
async function verifiedStorePids(port, { pidsOn = defaultPidsOn, commandOf = defaultCommandOf } = {}) {
	const ok = [];
	const foreign = [];

	for (const pid of await pidsOn(port)) {
		const command = await commandOf(pid);

		if (/(^|[\s/])chatstore(\s|$)/.test(command) && new RegExp(`--port[ =]${port}(\\s|$)`).test(command)) ok.push(pid);
		else foreign.push(pid);
	}

	return { ok, foreign };
}

/** The processes listening on `port` that really are llama-server (the chat model), and the others. Only the first list is ever stopped. */
async function verifiedModelPids(port, { pidsOn = defaultPidsOn, commandOf = defaultCommandOf } = {}) {
	const ok = [];
	const foreign = [];

	for (const pid of await pidsOn(port)) {
		const command = await commandOf(pid);

		if (/(^|[\s/])llama-server(\s|$)/.test(command)) ok.push(pid);
		else foreign.push(pid);
	}

	return { ok, foreign };
}

/** What to show when the restart did not work: why, and the by-hand way. */
function restartFailureText(why) {
	return `Margin could not restart its background service: ${why}.\n\nTo do it by hand, open Terminal in the Margin folder and run ./run.sh (stop the old one first with Ctrl+C, or quit it from Activity Monitor).`;
}

/**
 * The question asked when the store is older than the app. Restart is the default (Return); chats are never touched.
 * @returns {import('electron').MessageBoxOptions}
 */
function staleDialogOptions() {
	return {
		type: 'question',
		message: "Margin's background service is older than this app. Restart it?",
		detail: 'The background service is from an older version. Restarting takes a few seconds and stops anything it is doing; your chats are kept and the model keeps running.',
		buttons: ['Restart', 'Not now'],
		defaultId: 0,
		cancelId: 1
	};
}

module.exports = { staleDialogOptions, STORE_SRC, sourceBuildId, expectedBuildId, decideBuild, verifiedStorePids, verifiedModelPids, restartFailureText, lsofPath };
