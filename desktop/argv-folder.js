// A folder named on the command line of a LAUNCH becomes the project, and an opened folder is writable by the fenced shell.
// With "Let the shell start apps" on (Settings > Tools > This is my own Mac, board C-422), a command can run `open -n -a Margin --args ~/`:
// macOS starts the packaged app OUTSIDE the shell's sandbox and it hands its arguments to the running window (`second-instance`), or opens
// as the first window with them. The sandbox cannot refuse that launch (`lsopen` takes no filter that works), so the app asks first.
// A packaged app only: a dev run (`electron . ~/project`) is the person's own terminal and is never asked.

/**
 * @param {string} folder the folder the launch named
 * @param {{ packaged: boolean, ask: (folder: string) => Promise<boolean> }} options
 * @returns {Promise<boolean>} true when the folder may become the project
 */
async function argvFolderAllowed(folder, { packaged, ask }) {
	if (!packaged) return true;

	try {
		return (await ask(folder)) === true;
	} catch {
		return false; // a question that cannot be asked is a no
	}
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

module.exports = { argvFolderAllowed, argvFolderQuestion };
