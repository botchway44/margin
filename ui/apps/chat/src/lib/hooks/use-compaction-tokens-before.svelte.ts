import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { compactionTokensBefore } from '#lib/utils/compaction.ts';
import { untrack } from 'svelte';

/**
 * The context size a compaction shrank, for its header. It is read from the branch ahead of the node, so a message streaming in after
 * the node must not wake it: the value is worked out when the branch or the node changes.
 */
export function useCompactionTokensBefore(
	node: () => DatabaseMessage,
	compute: typeof compactionTokensBefore = compactionTokensBefore
) {
	// the node is found in the branch by its id, so only a different node wakes this, not a new object (or new text) for the same one
	const nodeId = $derived(node().id);
	const value = $derived.by(() => {
		void nodeId;

		return compute(conversationsStore.branchForCounts, untrack(node));
	});

	return {
		get value(): number | null {
			return value;
		}
	};
}
