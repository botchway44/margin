// Small pure helpers, kept apart from Electron so they can be tested with plain node.
const path = require('node:path');

/**
 * The folder named on the command line (`electron . ~/project`), or null.
 * argv is [electron, app path, ...extras]: flags and the app's own folder are not a project.
 */
function folderFromArgv(argv, cwd = process.cwd()) {
	const here = path.resolve(__dirname);
	const folders = argv
		.slice(1)
		.filter((a) => !a.startsWith('-'))
		.map((a) => path.resolve(cwd, a))
		.filter((a) => a !== here);

	return folders.length ? folders[folders.length - 1] : null;
}

/** Only the chat app itself may load in the window; everything else goes to the real browser. */
function isInternalUrl(url, base) {
	try {
		return new URL(url).origin === new URL(base).origin;
	} catch {
		return false;
	}
}

function isOpenableExternally(url) {
	try {
		const { protocol } = new URL(url);

		return protocol === 'https:' || protocol === 'http:';
	} catch {
		return false;
	}
}

function windowTitle(folder) {
	return folder ? `Llama Chat - ${path.basename(folder)} (${folder})` : 'Llama Chat';
}

module.exports = { folderFromArgv, isInternalUrl, isOpenableExternally, windowTitle };
