/* The pin notes a compaction has taken into the rebuilt pins block leave the messages the request carries, so they are told once. */

/** The parts of a stored message these functions read. */
export interface NoteMessage {
	pinDelta?: string;
	pinSeen?: string;
	type?: string;
	content?: string | readonly object[];
	timestamp?: number;
	convId?: string;
}

/** A compaction node with a summary: where the chat's earlier steps end. */
export const isCompactionBoundary = (m: NoteMessage): boolean =>
	m.type === 'compaction' && typeof m.content === 'string' && m.content.trim().length > 0;

/** True when the held block was built after this compaction node: the node's pin notes are in it. `builtAt` is when the block was built (a time), or undefined when none is held. */
export const blockCoversNode = (builtAt: number | undefined, node: NoteMessage): boolean =>
	(builtAt ?? 0) >= (node.timestamp ?? Infinity);

/** The last compaction node of the list, or undefined. */
function lastBoundary<T extends NoteMessage>(messages: readonly T[]): T | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		if (isCompactionBoundary(messages[i])) return messages[i];
	}

	return undefined;
}

/**
 * The request's messages with the pin notes of the steps a compaction kept as written removed, ONCE the block was rebuilt after that compaction (so they
 * are told once, not twice). Until then (the rebuild is still running, or it failed) the notes stay: the old block plus the notes is the whole truth.
 * `builtAt(conv)` is when the chat's held block was last built (a time), or undefined when none is held.
 */
export function foldPinNotes<T extends NoteMessage>(
	messages: readonly T[],
	builtAt: (conv: string) => number | undefined
): T[] {
	const node = lastBoundary(messages);

	if (!node?.convId || !blockCoversNode(builtAt(node.convId), node)) return [...messages];

	// the request lists a compaction's kept steps AFTER its node, so "before the compaction" is told by time, not by place
	return messages.map((m) =>
		m.pinDelta && (m.timestamp ?? Infinity) < (node.timestamp ?? 0)
			? { ...m, pinDelta: undefined, pinSeen: undefined }
			: m
	);
}
