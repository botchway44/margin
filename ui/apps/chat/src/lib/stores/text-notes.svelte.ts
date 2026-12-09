/**
 * Mark up, text files (docs/plans/annotate.md 5.4): the notes on each file, kept for the session under the file's path, so leaving a file
 * mid-way and coming back (Back, another tab) does not lose them. Sending or removing the last note drops them; quitting drops them.
 */
import type { TextNote } from '#lib/utils/annotate/text-notes.ts';

class TextNotesStore {
	private byFile = $state<Record<string, TextNote[]>>({});

	of(path: string): TextNote[] {
		return this.byFile[path] ?? [];
	}

	set(path: string, notes: TextNote[]): void {
		if (notes.length === 0) {
			delete this.byFile[path];

			return;
		}

		this.byFile[path] = notes;
	}
}

export const textNotesStore = new TextNotesStore();
