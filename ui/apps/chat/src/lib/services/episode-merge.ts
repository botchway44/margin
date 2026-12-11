/**
 * The merge of a chat's saved summaries by a stronger model (Claude, through `claude -p`), kept
 * by the chat store. See store/src/chatstore/consolidate.py.
 *
 * Both calls are best effort: a merge that cannot start or be read must never block or fail a
 * compaction. The chat then simply keeps using its own notes.
 */
import { STORE_URL } from './remote-db';
import { COMPACTION } from '#lib/constants/index.ts';

export interface MergedNotes {
	usable: boolean;
	consolidated?: string | null;
	covers?: number;
	later?: string[];
}

/**
 * Starts the merge for a chat. `allowExternal` is sent on every call: the store refuses without
 * it, because the text leaves this Mac. Returns true when a merge was started.
 */
export async function requestMerge(convId: string): Promise<boolean> {
	try {
		const response = await fetch(`${STORE_URL}/api/episodes/consolidate`, {
			body: JSON.stringify({ allowExternal: true, convId }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});

		if (!response.ok) {
			console.warn('Merge not started:', response.status);

			return false;
		}

		return ((await response.json()) as { started?: boolean }).started === true;
	} catch (error) {
		console.warn('Merge not started:', error);

		return false;
	}
}

/**
 * The notes a compaction should start from instead of the chat's own, once a merge covers some of
 * the episodes: the merged notes, then the summaries of the episodes after them. Null when there
 * is no usable merge (none yet, not enabled, or the files do not match this chat).
 */
export async function mergedEarlierNotes(
	convId: string,
	episodesSoFar: number
): Promise<string | null> {
	try {
		const response = await fetch(
			`${STORE_URL}/api/episodes?convId=${encodeURIComponent(convId)}&expect=${episodesSoFar}`
		);

		if (!response.ok) return null;

		return notesFromMerge((await response.json()) as MergedNotes);
	} catch {
		return null;
	}
}

export function notesFromMerge(merged: MergedNotes): string | null {
	if (!merged.usable || !merged.consolidated?.trim()) return null;

	const later = (merged.later ?? []).map((text) => text.trim()).filter(Boolean);

	return [merged.consolidated.trim(), ...later].join(COMPACTION.NOTES_SEPARATOR);
}
