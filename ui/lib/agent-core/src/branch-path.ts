import { MessageRole } from './enums.js';

/** A node of a conversation tree: what walking from a leaf up to the root needs. */
export interface BranchNode {
	id: string;
	parent: string | null;
	timestamp: number;
	type: string;
	role: string;
}

/**
 * Filters messages to get the conversation path from root to a specific leaf node.
 * If the leafNodeId doesn't exist, returns the path with the latest timestamp.
 *
 * @param messages - All messages in the conversation
 * @param leafNodeId - The target leaf node ID to trace back from
 * @param includeRoot - Whether to include root messages in the result
 * @returns Array of messages from root to leaf, sorted by timestamp
 */
export function filterByLeafNodeId<M extends BranchNode>(
	messages: readonly M[],
	leafNodeId: string,
	includeRoot: boolean = false
): readonly M[] {
	const result: M[] = [];
	const nodeMap = new Map<string, M>();

	// Build node map for quick lookups
	for (const msg of messages) {
		nodeMap.set(msg.id, msg);
	}

	// Find the starting node (leaf node or latest if not found)
	let startNode: M | undefined = nodeMap.get(leafNodeId);

	if (!startNode) {
		// If leaf node not found, use the message with latest timestamp
		let latestTime = -1;

		for (const msg of messages) {
			if (msg.timestamp > latestTime) {
				startNode = msg;
				latestTime = msg.timestamp;
			}
		}
	}

	// Traverse from leaf to root, collecting messages
	let currentNode: M | undefined = startNode;

	while (currentNode) {
		// Include message if it's not root, or if we want to include root
		if (currentNode.type !== 'root' || includeRoot) {
			result.push(currentNode);
		}

		// Stop traversal if parent is null (reached root)
		if (currentNode.parent === null) {
			break;
		}

		currentNode = nodeMap.get(currentNode.parent);
	}

	// root first, so messages of the same timestamp (results of parallel tool calls) keep their
	// order through the stable sort below
	result.reverse();

	// Sort: system messages first, then by timestamp
	result.sort((a, b) => {
		if (a.role === MessageRole.SYSTEM && b.role !== MessageRole.SYSTEM) return -1;

		if (a.role !== MessageRole.SYSTEM && b.role === MessageRole.SYSTEM) return 1;

		return a.timestamp - b.timestamp;
	});

	return result;
}
