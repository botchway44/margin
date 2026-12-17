'use strict';
// Show in Finder (docs/plans/files-browser.md, C-421 slice 3). The chat page asks for the CHAT'S ID and a path RELATIVE to its folder, never a machine
// path. Only the store can turn those into a place on disk (POST /api/artifacts/reveal: the desktop pairing token only, the same fence that opens a
// file), and this file then checks the answer AGAIN before Finder is told anything: an absolute path inside the data folder AND inside this chat's own folder (the store names it as `chatRoot`; a fooled store cannot reach another chat's private files), no link anywhere on it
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
	/** Is this run chat's folder name one of THIS chat's? A chat's folder is named by its id; a run opened as a chat (`sched-<job>-<run>`) sits in `.../runs/<run>`. */
	function namesChat(chat, folder) {
		const base = nodePath.basename(folder);

		return base === chat || (chat.startsWith('sched-') && chat.endsWith(`-${base}`) && nodePath.basename(nodePath.dirname(folder)) === 'runs');
	}

	/** The store's answer, checked again against the data folder AND this chat's own folder: `{ place }` to reveal, `{ gone: true }` for an entry that is no longer there, else `{}`. */
	function checked(found, chat) {
		const none = {};
		const answered = found && typeof found === 'object' && typeof found.path === 'string' ? found.path : '';
		const home = found && typeof found === 'object' && typeof found.chatRoot === 'string' ? found.chatRoot : '';

		for (const text of [answered, home]) {
			if (!text || text.includes('\0') || !nodePath.isAbsolute(text) || nodePath.normalize(text) !== text) return none;
		}

		try {
			const root = fs.realpathSync(dataDir);

			if (fs.realpathSync(home) !== home || !home.startsWith(root + nodePath.sep) || !namesChat(chat, home) || !fs.lstatSync(home).isDirectory()) return none;
			if (!answered.startsWith(home + nodePath.sep)) return none;

			try {
				fs.lstatSync(answered);
			} catch (error) {
				return error && error.code === 'ENOENT' ? { gone: true } : none;
			}

			if (fs.realpathSync(answered) !== answered) return none;

			const info = fs.lstatSync(answered);

			return info.isSymbolicLink() || !(info.isFile() || info.isDirectory()) ? none : { place: answered };
		} catch {
			return none;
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

		const { place, gone } = checked(answer, chat);

		if (!place) return { ok: false, error: gone ? GONE : REFUSED };

		shell.showItemInFolder(place);

		return { ok: true };
	};
}

module.exports = { createReveal, GONE, REFUSED };
