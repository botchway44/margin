/**
 * The tools the chat store judges by where the path REALLY leads (links, `..`, case, the store's private folders): the file tools, the media reader and the
 * shell (store/src/chatstore/folderguard.py FILE_TOOLS and SHELL_TOOLS). The app's page and margin-cli both refuse one of these when the store gives no verdict
 * (down, a 404, an error, too slow): silence is never "yes". One list and one wording, here.
 */
export const JUDGED_TOOLS: readonly string[] = ['read_file', 'write_file', 'edit_file', 'file_glob_search', 'grep_search', 'read_media', 'exec_shell_command'];

/** The words for a judged call the store did not answer ('' for any other tool). */
export function unansweredReason(tool: string): string {
	if (!JUDGED_TOOLS.includes(tool)) return '';

	return tool === 'write_file' || tool === 'edit_file'
		? "Margin's store could not be reached, so it could not keep the earlier version of the file. Nothing was written. Try again in a moment."
		: "Margin's store could not be reached, so it could not check where this path really leads. Nothing was read or run. Try again in a moment.";
}
