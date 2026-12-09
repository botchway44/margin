/**
 * How much of the stored notes one question may read (docs/plans/memory-v2.md section 5.4): at most COMPACTION.MEMORY_BUDGET.NOTES notes
 * opened (a node or a group of the summary tree) and COMPACTION.MEMORY_BUDGET.EXACT_WORDS lookup of the exact words (the transcript, a
 * summary file, the ledger, or a search of the notes folder). After that the call is refused with a message that tells the model to answer or
 * say it does not know, so a model that keeps opening files cannot spend the whole window on them.
 *
 * The model opens a note with the file tool it already has (`read_file`), so this reads the path in the call: only files in an `episodes`
 * folder count, and every other read is untouched. A fresh budget is made for every run, which is every new message from the person.
 */
import { COMPACTION } from '#lib/constants/index.ts';
import { BuiltInTool } from '#lib/enums/index.ts';

export type MemoryReadKind = 'note' | 'exact';

const NOTE_FILE = /(?:^|\/)episodes\/(?:node|group)-\d{2,4}\.md$/;
const EXACT_FILE = /(?:^|\/)episodes(?:\/(?:episode|ledger)-\d{2,4}\.[\w.]+)?\/?$/;

/** What a tool call reads of the stored notes, or null when it does not touch them. */
export function memoryReadKind(toolName: string, argsJson: string): MemoryReadKind | null {
	if (toolName !== BuiltInTool.SERVER_READ_FILE && toolName !== BuiltInTool.SERVER_GREP_SEARCH) return null;

	let path = '';

	try {
		const args: Record<string, string> = JSON.parse(argsJson || '{}');

		path = typeof args.path === 'string' ? args.path.replaceAll('\\', '/') : '';
	} catch {
		return null;
	}

	if (NOTE_FILE.test(path)) return 'note';

	return EXACT_FILE.test(path) ? 'exact' : null;
}

export class MemoryBudget {
	private notes = 0;
	private exact = 0;

	/** Ask before running a call: null to run it (it is counted), or the text to give the model instead. */
	charge(toolName: string, argsJson: string): string | null {
		const kind = memoryReadKind(toolName, argsJson);

		if (kind === null) return null;

		if (kind === 'note') {
			if (this.notes >= COMPACTION.MEMORY_BUDGET.NOTES) return COMPACTION.MEMORY_BUDGET.REFUSED;

			this.notes++;

			return null;
		}

		if (this.exact >= COMPACTION.MEMORY_BUDGET.EXACT_WORDS) return COMPACTION.MEMORY_BUDGET.REFUSED;

		this.exact++;

		return null;
	}
}
