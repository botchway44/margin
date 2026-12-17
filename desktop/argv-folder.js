// A folder named on the command line of a LAUNCH becomes the project, and an opened folder is writable by the fenced shell.
// With "Let the shell start apps" on (Settings > Tools > This is my own Mac, board C-422), a command can run `open -n -a Margin --args ~/`:
// macOS starts the packaged app OUTSIDE the shell's sandbox and it hands its arguments to the running window (`second-instance`), or opens
// as the first window with them. The sandbox cannot refuse that launch (`lsopen` takes no filter that works), so the app asks first.
// It asks in a dev run too (`electron . ~/project`): the question is cheap, and who started the program is not something a launch can prove.

/**
 * @param {string} folder the folder the launch named
 * @param {{ trusted?: boolean, ask: (folder: string) => Promise<boolean> }} options
 * @returns {Promise<boolean>} true when the folder may become the project
 */
async function argvFolderAllowed(folder, { trusted = false, ask }) {
	if (trusted) return true;

	try {
		return (await ask(folder)) === true;
	} catch {
		return false; // a question that cannot be asked is a no
	}
}

/**
 * Only an end-to-end test run skips the question (a spec that opens the app with a folder), and never a packaged app: the shell can start a packaged Margin
 * with an environment of its own (`open --env`), so a switch in the environment must not be able to say yes for it.
 * @param {{ packaged: boolean, env: Record<string, string | undefined> }} where
 */
function trustedByTest({ packaged, env }) {
	return !packaged && env.MARGIN_TEST_ARGV_FOLDER_OK === '1';
}

/**
 * The question the window shows (Electron's message box options): the folder, in plain words, and "Don't open" as the first, default button.
 * @param {string} folder
 * @returns {import('electron').MessageBoxOptions}
 */
function argvFolderQuestion(folder) {
	return {
		type: 'question',
		buttons: ["Don't open", 'Open it'],
		defaultId: 0,
		cancelId: 0,
		message: `Open ${folder} as the project?`,
		detail: 'Another program asked Margin to work in this folder. Only open it if you asked for that. Margin can change files in an opened folder.'
	};
}

module.exports = { argvFolderAllowed, argvFolderQuestion, trustedByTest };
