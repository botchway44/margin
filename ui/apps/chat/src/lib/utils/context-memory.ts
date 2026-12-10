/**
 * The Context tab's Memory screens, as plain data (C3): one row per scope of the notes (your own, this chat's, a job's, the summary
 * tree's manifest), the files inside a scope, where a row goes, and what this run has read of the stored notes. Names and sizes only:
 * no text of a note is ever here. Counting the texts is the store's job (stores/context-panel.svelte.ts); this only arranges the numbers.
 */
import { COMPACTION } from '#lib/constants/index.ts';
import type { MemoryUsage } from '#lib/utils/memory-budget.ts';
import { memoryLinks } from '#lib/utils/memory-page.ts';

export type MemoryScopeKey = 'me' | 'workspace' | 'chat' | 'job' | 'tree';

export interface MemoryFileCount {
	/** True when the file was cut to its share of the window (the full copy is kept on disk). */
	cut: boolean;
	exact: boolean;
	/** The file's name, as `rules.md`. */
	file: string;
	/** Where the store read it from: me/, this chat's project (workspace), this chat's folder, or (in a run chat) the parent chat's or the job's. */
	scope: 'me' | 'workspace' | 'chat' | 'parent' | 'job';
	tokens: number;
}

export interface MemoryFileRow {
	exact: boolean;
	file: string;
	/** The one short line under the name ("Cut to fit"), or ''. */
	line: string;
	scope: MemoryFileCount['scope'];
	tokens: number;
}

export interface MemoryScopeRow {
	exact: boolean;
	files: MemoryFileRow[];
	key: MemoryScopeKey;
	label: string;
	line: string;
	tokens: number;
}

const SCOPE_TEXT: Record<MemoryScopeKey, { label: string; line: string }> = {
	chat: { label: 'This chat', line: 'Its rules and progress' },
	job: { label: 'Job notes', line: 'The job and its parent chat' },
	me: { label: 'About you', line: 'Your notes, in every chat' },
	tree: { label: 'Earlier parts', line: 'The list of stored parts' },
	workspace: { label: 'This project', line: 'Its notes, shared by the chats in it' }
};
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The scope rows, in the order the prompt has them. A scope with nothing in it is left out. `manifest` is the list of stored parts a compaction left in the prompt. */
export function memoryScopes(
	files: MemoryFileCount[],
	manifest: { exact: boolean; tokens: number } | null
): MemoryScopeRow[] {
	const groups: Array<[MemoryScopeKey, MemoryFileCount[]]> = [
		['me', files.filter((f) => f.scope === 'me')],
		['workspace', files.filter((f) => f.scope === 'workspace')],
		['chat', files.filter((f) => f.scope === 'chat')],
		['job', files.filter((f) => f.scope === 'parent' || f.scope === 'job')]
	];
	const rows: MemoryScopeRow[] = [];

	for (const [key, group] of groups) {
		if (group.length === 0) continue;

		rows.push({
			exact: group.every((f) => f.exact),
			files: group.map((f) => ({
				exact: f.exact,
				file: f.file,
				line: f.cut ? 'Cut to fit, the full copy is kept' : '',
				scope: f.scope,
				tokens: f.tokens
			})),
			key,
			label: SCOPE_TEXT[key].label,
			line: `${SCOPE_TEXT[key].line} (${count(group.length, 'file')})`,
			tokens: group.reduce((n, f) => n + f.tokens, 0)
		});
	}

	if (manifest && manifest.tokens > 0)
		rows.push({
			exact: manifest.exact,
			files: [],
			key: 'tree',
			label: SCOPE_TEXT.tree.label,
			line: SCOPE_TEXT.tree.line,
			tokens: manifest.tokens
		});

	return rows;
}

const NOTE_KEYS = ['rules', 'progress', 'notes', 'notebook'] as const;

/** The Memory page for one file, or null when it has none (a job's notes, a file the page does not know): a row without a page does not navigate. */
export function memoryFileHref(
	scope: MemoryFileCount['scope'],
	file: string,
	convId: string
): string | null {
	const key = NOTE_KEYS.find((k) => file === `${k}.md`);

	if (!key) return null;

	if (scope === 'me') return memoryLinks.about(key);

	return scope === 'chat' ? memoryLinks.note(convId, key) : null;
}

/** "Notes read 1 of 2 this run. Exact-words lookups 0 of 1." (the limits are the budget's own). */
export function budgetLine(usage: MemoryUsage): string {
	return `Notes read ${usage.notes} of ${COMPACTION.MEMORY_BUDGET.NOTES} this run. Exact-words lookups ${usage.exact} of ${COMPACTION.MEMORY_BUDGET.EXACT_WORDS}.`;
}

export interface OpenedNodeRow {
	href: string;
	id: string;
	label: string;
}

/** The stored parts the model opened this run: a name and the node page, never the text. `n3` is "Stored part 3", `g1` "Group 1". */
export function openedNodeRows(ids: string[], convId: string): OpenedNodeRow[] {
	return ids.map((id) => ({
		href: memoryLinks.node(convId, id),
		id,
		label: id.startsWith('g') ? `Group ${id.slice(1)}` : `Stored part ${id.slice(1)}`
	}));
}
