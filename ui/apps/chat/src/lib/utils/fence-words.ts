/**
 * The plain words for the shell fence (docs/plans/shell-fence.md section 7): the card question, the
 * line under a tool block when the fence stopped something, the text the model reads, the prompt for
 * a Mac where the fence cannot run, and the settings line. One place, so the card, the note and the
 * settings say the same thing.
 */
import { FENCE_MODEL_HEAD, fenceModelText, firstRefusedPath } from '@margin/agent-core';

export { fenceModelText, firstRefusedPath };

export const FENCE_ONCE_LABEL = 'Allow once';
export const FENCE_ALWAYS_LABEL = 'Always allow for this project';
export const FENCE_REJECT_LABEL = 'Reject';

export const FENCE_NOTE =
	"Stopped by Margin's fence: this command tried to change or read something outside this chat's folders.";

export const FENCE_UNFENCED_QUESTION = 'Run this command? It is not fenced on this Mac.';
export const FENCE_UNFENCED_LABELS = ['Run once', 'Reject'] as const;

export function fenceOutsideQuestion(folder: string): string {
	return `Let this command change files in ${folder}?`;
}

/**
 * The shell card's words. A folder the fence never opens (the home folder, which holds Margin's private data) is never offered as a change:
 * approving it only lets the command run, and it can read there.
 */
export function fenceCard(outside: { dirs: string[]; lockedDirs?: string[]; paths?: string[] }): {
	question: string;
	note: string;
	once: string;
	/** false: no folder here could be kept by "Always allow", so it is not offered */
	remember: boolean;
} {
	const locked = outside.lockedDirs ?? [];
	const open = outside.dirs.find((dir) => !locked.includes(dir));

	if (locked.length === 0) {
		return {
			note: '',
			once: FENCE_ONCE_LABEL,
			question: fenceOutsideQuestion(open ?? outside.paths?.[0] ?? ''),
			remember: true
		};
	}

	const why = `Margin never lets a command change files there, because ${locked.join(' and ')} holds Margin's own private data.`;

	return open
		? { note: why, once: FENCE_ONCE_LABEL, question: fenceOutsideQuestion(open), remember: true }
		: {
				note: `${why} To save a file, use a folder inside it.`,
				once: 'Run, read only',
				question: `Run this command? It can only read in ${locked.join(' and ')}.`,
				remember: false
			};
}

/** The one line under a tool block, only when this result is one the fence refused. */
export function fenceNoteFor(toolResult: string | undefined): string | undefined {
	return toolResult?.includes(FENCE_MODEL_HEAD) ? FENCE_NOTE : undefined;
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
