'use strict';
// The approval key after the app's name changed (C-70). Three small, pure pieces the schedule controller uses:
//   - oldKeyDirs: where earlier versions kept the key file (the app's folder was named after the package, then "Llama Chat");
//   - migrateKey: copy that file to the new folder ONCE, only if the new app can read it. The old file is never touched;
//   - keyDecision / keyChangedDialog: what to do when the store holds a different public key. It is never replaced silently.
// The key is encrypted with the macOS Keychain under the app's name, so a file made under another name often cannot be read
// by this one. Then it is not copied (a copy nobody can read would hide the problem), and the person is asked instead.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KEY_FILE = 'schedule-approver.key';

function oldKeyDirs(appData) {
	return ['llama-chat-desktop', 'Llama Chat'].map((name) => path.join(appData, name));
}

/** Copy an old key file into keyDir when keyDir has none. Returns { status: 'present' | 'migrated' | 'unreadable' | 'none', from? }. */
function migrateKey({ keyDir, oldDirs, safeStorage, keyFile = KEY_FILE }) {
	const target = path.join(keyDir, keyFile);

	if (fs.existsSync(target)) return { status: 'present' };

	let unreadable = false;

	for (const dir of oldDirs) {
		const source = path.join(dir, keyFile);

		if (!fs.existsSync(source)) continue;

		const temp = `${target}.migrating`;

		try {
			fs.mkdirSync(keyDir, { recursive: true });
			fs.copyFileSync(source, temp);
			fs.chmodSync(temp, 0o600);
			crypto.createPrivateKey(safeStorage.decryptString(fs.readFileSync(temp))); // the copy must open with THIS app's key store
			fs.renameSync(temp, target);

			return { status: 'migrated', from: dir };
		} catch {
			fs.rmSync(temp, { force: true });
			unreadable = true;
		}
	}

	return { status: unreadable ? 'unreadable' : 'none' };
}

/** 'register' (the store has no key yet), 'match', or 'mismatch' (ask the person; never replace on our own). */
function keyDecision(storeKey, mine) {
	if (storeKey === null || storeKey === undefined) return 'register';

	return storeKey === mine ? 'match' : 'mismatch';
}

const KEY_CHANGED_NOTE = "This computer's approval key changed, so approvals made before do not count. Approve the task again and choose \"Replace and re-approve\" to carry on.";

function keyChangedDialog() {
	return {
		message: "This computer's approval key changed.",
		detail: 'Existing approvals will stop counting until you approve each task again. Replace the key?',
		buttons: ['Replace and re-approve', 'Cancel'],
		defaultId: 1,
		cancelId: 1
	};
}

module.exports = { KEY_FILE, KEY_CHANGED_NOTE, oldKeyDirs, migrateKey, keyDecision, keyChangedDialog };
