/**
 * Paging a long chat: older messages are prepended above the current ones.
 * These helpers keep the list ordered (oldest first), drop duplicates,
 * decide when to fetch more, and preserve scroll position after a prepend.
 */

export interface HasId {
	id: string;
}

/**
 * Returns older messages followed by current ones, oldest first.
 * Duplicates (same id) are removed, keeping the CURRENT copy.
 * Does not mutate its arguments.
 */
export function mergeOlder<T extends HasId>(current: T[], older: T[]): T[] {
	const currentIds = new Set(current.map((m) => m.id));
	const uniqueOlder = older.filter((m) => !currentIds.has(m.id));

	return [...uniqueOlder, ...current];
}

/**
 * Returns true only when hasMore is true, not loading, and scrollTop <= threshold.
 */
export function shouldLoadMore(
	scrollTop: number,
	threshold: number,
	hasMore: boolean,
	loading: boolean
): boolean {
	return hasMore && !loading && scrollTop <= threshold;
}

/**
 * Returns the scrollTop that keeps the same message in view after older rows
 * were added above. Never returns a negative value.
 */
export function keepScrollAfterPrepend(
	heightBefore: number,
	heightAfter: number,
	scrollTopBefore: number
): number {
	return Math.max(0, scrollTopBefore + (heightAfter - heightBefore));
}
