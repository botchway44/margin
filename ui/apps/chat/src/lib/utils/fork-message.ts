import type { DatabaseMessage } from '#lib/types/index.ts';

/**
 * The copy of a message that goes into a forked chat. A compaction node's `manifest` points at note files in the SOURCE chat's folder
 * (store memory_tree.py); the fork has no such folder, so the copy drops it and the frame falls back to the plain hint. The summary and
 * the ledger lines are kept: they are text.
 */
export function messageForFork(
	msg: DatabaseMessage,
	ids: { id: string; convId: string; parent: string | null; children: string[] },
	includeAttachments: boolean
): DatabaseMessage {
	return {
		...msg,
		...ids,
		extra: includeAttachments ? msg.extra : undefined,
		manifest: undefined,
		// the fork's pins are copied by the store and reach its first request in the block: the source's notes would tell them twice
		pinDelta: undefined,
		pinSeen: undefined
	};
}
