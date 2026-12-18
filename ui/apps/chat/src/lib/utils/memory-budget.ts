/**
 * How much of the stored notes one question may read (docs/plans/memory-v2.md section 5.4): at most COMPACTION.MEMORY_BUDGET.NOTES notes
 * opened (a node or a group of the summary tree) and COMPACTION.MEMORY_BUDGET.EXACT_WORDS lookup of the exact words (the transcript, a
 * summary file, the ledger, or a search of the notes folder). After that the call is refused with a message that tells the model to answer or
 * say it does not know, so a model that keeps opening files cannot spend the whole window on them.
 *
 * The model opens a note with the file tool it already has (`read_file`), so this reads the path in the call: only files in an `episodes`
 * folder count, and every other read is untouched. A fresh budget is made at the start of every run (the agent loop that one send of a message starts), so every new message from the person starts again; tool rounds inside one run share it. The call is counted only when it is allowed to run: the caller asks AFTER the folder guard, so a call the guard denies does not spend it.
 */
import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import { BuiltInTool } from '#lib/enums/tools.enums.ts';

export type MemoryReadKind = 'note' | 'exact';

const NOTE_FILE = /(?:^|\/)episodes\/(?:node|group)-\d{2,4}\.md$/;
const EXACT_FILE = /(?:^|\/)episodes(?:\/(?:episode|ledger)-\d{2,4}\.[\w.]+)?\/?$/;

/** The path with `//`, `/./` and `..` resolved, so `episodes/./node-01.md` and `episodes//x/../node-01.md` count as the file they are. */
export function normalizePath(path: string): string {
	const out: string[] = [];

	for (const part of path.replaceAll('\\', '/').split('/')) {
		if (part === '' || part === '.') continue;

		if (part === '..') out.pop();
		else out.push(part);
	}

	return `${path.startsWith('/') ? '/' : ''}${out.join('/')}`;
}

/** What a tool call reads of the stored notes, or null when it does not touch them. */
export function memoryReadKind(toolName: string, argsJson: string): MemoryReadKind | null {
	if (toolName !== BuiltInTool.SERVER_READ_FILE && toolName !== BuiltInTool.SERVER_GREP_SEARCH) return null;

	let path = '';

	try {
		const args: Record<string, string> = JSON.parse(argsJson || '{}');

		path = typeof args.path === 'string' ? normalizePath(args.path) : '';
	} catch {
		return null;
	}

	if (NOTE_FILE.test(path)) return 'note';

	return EXACT_FILE.test(path) ? 'exact' : null;
}

const NODE_FILE_ID = /(?:^|\/)episodes\/(node|group)-(\d{2,4})\.md$/;

/** The summary-tree id of the note a call opens (`node-03.md` is `n3`, `group-01.md` is `g1`: what the Memory page's node address uses), or null. */
export function memoryNoteId(toolName: string, argsJson: string): string | null {
	if (memoryReadKind(toolName, argsJson) !== 'note') return null;

	let path = '';

	try {
		const args: Record<string, string> = JSON.parse(argsJson || '{}');

		path = typeof args.path === 'string' ? normalizePath(args.path) : '';
	} catch {
		return null;
	}

	const found = NODE_FILE_ID.exec(path);

	return found ? `${found[1] === 'node' ? 'n' : 'g'}${Number(found[2])}` : null;
}

/** What one run has read of the stored notes so far: for the Context tab (names and counts only). */
export interface MemoryUsage {
	exact: number;
	notes: number;
	/** The ids of the notes opened, in the order they were opened. */
	opened: string[];
}

export class MemoryBudget {
	private notes = 0;
	private exact = 0;
	private opened: string[] = [];

	/** A copy of what was spent: changing it changes nothing here. */
	usage(): MemoryUsage {
		return { exact: this.exact, notes: this.notes, opened: [...this.opened] };
	}

	/** Give back what a call spent when it failed (a missing file, a refused read): only a read that gave text counts as an open. */
	refund(toolName: string, argsJson: string): void {
		const kind = memoryReadKind(toolName, argsJson);

		if (kind === 'note') {
			this.notes = Math.max(0, this.notes - 1);

			const id = memoryNoteId(toolName, argsJson);
			const at = id === null ? -1 : this.opened.lastIndexOf(id);

			if (at >= 0) this.opened.splice(at, 1);
		} else if (kind === 'exact') this.exact = Math.max(0, this.exact - 1);
	}

	/** Ask before running a call: null to run it (it is counted), or the text to give the model instead. */
	charge(toolName: string, argsJson: string): string | null {
		const kind = memoryReadKind(toolName, argsJson);

		if (kind === null) return null;

		if (kind === 'note') {
			if (this.notes >= COMPACTION.MEMORY_BUDGET.NOTES) return COMPACTION.MEMORY_BUDGET.REFUSED;

			this.notes++;

			const id = memoryNoteId(toolName, argsJson);

			if (id !== null) this.opened.push(id);

			return null;
		}

		if (this.exact >= COMPACTION.MEMORY_BUDGET.EXACT_WORDS) return COMPACTION.MEMORY_BUDGET.REFUSED;

		this.exact++;

		return null;
	}
}
