/**
 * What a compaction records about its own size, on the compaction node beside `kept`: the tokens the chat held before it and the tokens
 * it left behind. Both are written when the compaction finishes (the two places that stamp its size), never worked out later. An older
 * compaction has neither number: the Context tab shows only its time, and nothing is made up.
 */
import type { DatabaseMessage } from '#lib/types/index.ts';
import { compactedWhen } from '#lib/utils/compacted-when.ts';
import { formatTokens } from '#lib/utils/context-breakdown.ts';

/** The size before: what the last reply of the chat really held, or the rough estimate when no reply reported it (then it is marked approximate). */
export function beforeRecord(real: number | null, estimate: number): { contextApproximate: boolean; contextBefore: number } {
	return real !== null && real > 0 ? { contextApproximate: false, contextBefore: real } : { contextApproximate: true, contextBefore: estimate };
}

/** The size after, once it is known: real from the re-encoded summary, or an estimate. The pair is approximate when either number is. */
export function afterRecord(tokens: number, estimated: boolean, beforeWasApproximate: boolean): { contextAfter: number; contextApproximate: boolean } {
	return { contextAfter: tokens, contextApproximate: estimated || beforeWasApproximate };
}

/** "Last compacted Tue 14:02, 21K before, 4K after, 3 steps kept as written." Only what was recorded is said. */
export function lastCompactedText(node: Pick<DatabaseMessage, 'contextAfter' | 'contextApproximate' | 'contextBefore' | 'kept' | 'timestamp'>, now: number = Date.now()): string {
	const about = node.contextApproximate ? 'about ' : '';
	const facts = [
		typeof node.contextBefore === 'number' ? `${about}${formatTokens(node.contextBefore)} before` : '',
		typeof node.contextAfter === 'number' ? `${about}${formatTokens(node.contextAfter)} after` : '',
		typeof node.kept === 'number' ? `${node.kept} ${node.kept === 1 ? 'step' : 'steps'} kept as written` : ''
	].filter(Boolean);

	return `Last compacted ${compactedWhen(node.timestamp, now)}${facts.length > 0 ? `, ${facts.join(', ')}` : ''}.`;
}
