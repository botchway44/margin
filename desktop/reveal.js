'use strict';
// Show in Finder (docs/plans/files-browser.md, C-421 slice 3). The chat page asks for the CHAT'S ID and a path RELATIVE to its folder, never a machine
// path. Only the store can turn those into a place on disk (POST /api/artifacts/reveal: the desktop pairing token only, the same fence that opens a
// file), and this file then checks the answer AGAIN before Finder is told anything: an absolute path inside the data folder, no link anywhere on it
// (realpath equals the path), the entry still there and not a link. It only ever REVEALS (`shell.showItemInFolder`: Finder selects the item); it never
// opens anything, because opening a model-made `x.app` folder or an executable would run it. main.js lets only the chat page's main frame call it
// (lock-down.js fromChatPage). test/reveal.test.js asserts all of it with a fake shell, fake store and real temporary folders.
const nodePath = require('node:path');

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_PATH = 1024;
const GONE = 'That file is not there any more.';
const REFUSED = 'That cannot be shown in Finder.';

/**
 * @param {{ fetch: typeof fetch, storeUrl: string, token: () => (string | undefined), shell: { showItemInFolder: (p: string) => void }, dataDir: string, fs: typeof import('node:fs') }} deps
 * `shell` is called THROUGH this object (never a destructured copy), so a test can replace what Finder is told.
 */
function createReveal({ fetch, storeUrl, token, shell, dataDir, fs }) {
	/** The store's answer, checked again: the path to reveal, or null. */
	function checked(found) {
		const answered = found && typeof found === 'object' && typeof found.path === 'string' ? found.path : '';

		if (!answered || answered.includes('\0') || !nodePath.isAbsolute(answered) || nodePath.normalize(answered) !== answered) return null;

		try {
			const root = fs.realpathSync(dataDir);

			if (fs.realpathSync(answered) !== answered || !answered.startsWith(root + nodePath.sep)) return null;

			const info = fs.lstatSync(answered);

			return info.isSymbolicLink() || !(info.isFile() || info.isDirectory()) ? null : answered;
		} catch {
			return null;
		}
	}

	return async function reveal(args) {
		const chat = args && typeof args === 'object' ? args.chat : undefined;
		const rel = args && typeof args === 'object' ? args.path : undefined;

		if (typeof chat !== 'string' || !SAFE_ID.test(chat) || typeof rel !== 'string' || !rel || rel.length > MAX_PATH || rel.includes('\0')) return { ok: false, error: REFUSED };
		if (nodePath.isAbsolute(rel) || rel.startsWith('~') || rel.split('/').some((piece) => piece === '' || piece === '.' || piece === '..')) return { ok: false, error: REFUSED };

		const paired = token();

		if (!paired) return { ok: false, error: REFUSED };

		let answer;

		try {
			const response = await fetch(`${storeUrl}/api/artifacts/reveal`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-token': paired }, body: JSON.stringify({ chat, path: rel }) });

			if (response.status === 404) return { ok: false, error: GONE };
			if (!response.ok) return { ok: false, error: REFUSED };

			answer = await response.json();
		} catch {
			return { ok: false, error: REFUSED };
		}

		const place = checked(answer);

		if (!place) return { ok: false, error: answer && typeof answer === 'object' && answer.path && !fs.existsSync(String(answer.path)) ? GONE : REFUSED };

		shell.showItemInFolder(place);

		return { ok: true };
	};
}

module.exports = { createReveal, GONE, REFUSED };
