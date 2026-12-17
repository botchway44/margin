/**
 * The plain words for the shell fence (docs/plans/shell-fence.md section 7): the card question, the
 * line under a tool block when the fence stopped something, the text the model reads, the prompt for
 * a Mac where the fence cannot run, and the settings line. One place, so the card, the note and the
 * settings say the same thing.
 */
export const FENCE_ONCE_LABEL = 'Allow once';
export const FENCE_ALWAYS_LABEL = 'Always allow for this project';
export const FENCE_REJECT_LABEL = 'Reject';

export const FENCE_NOTE =
	"Stopped by Margin's fence: this command tried to change or read something outside this chat's folders.";

const MODEL_HEAD = "Margin's fence refused part of this command";
const MODEL_TAIL =
	'Do not try another way around it. Ask the person to attach the folder if it is needed.';
const MODEL_TAIL_NETWORK =
	'Do not try another way around it. Ask the person to attach the folder if it is needed. If it was a connection, a socket, an app or an Apple Event, tell them it was refused: they can allow it in Settings > Tools > This is my own Mac.';

export const FENCE_UNFENCED_QUESTION = 'Run this command? It is not fenced on this Mac.';
export const FENCE_UNFENCED_LABELS = ['Run once', 'Reject'] as const;

export function fenceOutsideQuestion(folder: string): string {
	return `Let this command change files in ${folder}?`;
}

/** What the model reads when the fence refused part of a command; the first refused path when known. */
export function fenceModelText(firstPath: string | undefined): string {
	if (firstPath) {
		return `${MODEL_HEAD} (Operation not permitted outside this chat's folders: ${firstPath}). ${MODEL_TAIL}`;
	}

	// no file named: a connection, a socket, an app start or an Apple Event is the person's choice in Settings (board C-422); the hint appears only here, never for a refused file
	return `${MODEL_HEAD} (no file was named: it may be a connection to a local address, a local socket, starting an app or an Apple Event). ${MODEL_TAIL_NETWORK}`;
}

/** The first path in a line like "touch: /x/y: Operation not permitted", if the output names one. */
export function firstRefusedPath(output: string): string | undefined {
	for (const line of output.split('\n')) {
		const match = /(?:^|[\s:'"])((?:\/|~\/)[^\s:'"]+)[^\n]*operation not permitted/i.exec(line);

		if (match) return match[1];
	}

	return undefined;
}

/** The one line under a tool block, only when this result is one the fence refused. */
export function fenceNoteFor(toolResult: string | undefined): string | undefined {
	return toolResult?.includes(MODEL_HEAD) ? FENCE_NOTE : undefined;
}

/** The line under "Approve tool calls". */
export function fenceSettingsLine(fenced: boolean): string {
	return fenced
		? "Shell commands run inside a fence: they can change only this chat's folders."
		: 'Shell commands are not fenced on this Mac, so Margin asks before each one.';
}

/** The one-time note for an install that ran on "everything" before the default became the opened folder. */
export const FENCE_APPROVAL_NOTE =
	'Tools keep running without asking, as before. New installs ask before a command leaves the opened folder. You can change this in Settings > Tools > Approve tool calls.';
