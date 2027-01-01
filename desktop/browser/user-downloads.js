'use strict';
// The person's own copy of a browser download, in their Downloads folder (browser/downloads.js). The chat's copy is the store's; this one is for the person.
// Nothing is replaced and no link is followed: the copy is created exclusively, so a taken name (a file, a folder or a link) moves on to "name (2)".
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_NAME = 120;

/** A page's file name as a plain file name: no folders, no control characters, no leading dot, clipped with its ending kept. */
function safeName(raw) {
	const base = String(raw ?? '').split(/[\\/]/).pop().replace(/[\p{C}:]/gu, '_').replace(/^[.\s]+/, '').trim();
	const ext = path.extname(base).slice(0, 20);
	const stem = base.slice(0, base.length - ext.length).slice(0, MAX_NAME - ext.length);

	return stem + ext || 'download';
}

/** The macOS quarantine flag, as on the chat's copy. Nothing off a Mac. */
const flagQuarantine = (file) => new Promise((resolve) => {
	if (process.platform !== 'darwin') return resolve();

	const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Margin;`;

	execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, file], { timeout: 10_000 }, () => resolve());
});

/** Copy `source` into `folder` under the page's name. Answers the path written. */
async function copyToDownloads(source, folder, name, quarantine = flagQuarantine) {
	const clean = safeName(name);
	const ext = path.extname(clean);
	const stem = clean.slice(0, clean.length - ext.length);

	for (let n = 1; n <= 1000; n += 1) {
		const file = path.join(folder, n === 1 ? clean : `${stem} (${n})${ext}`);

		try {
			await fs.promises.copyFile(source, file, fs.constants.COPYFILE_EXCL);
		} catch (error) {
			if (error.code === 'EEXIST') continue;
			throw error;
		}

		await quarantine(file);

		return file;
	}

	throw new Error('too many files with this name');
}

module.exports = { copyToDownloads, safeName };
