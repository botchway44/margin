/**
 * The rules behind the "Needs you" list, pure so they are tested without a screen: how many items to show, and when to
 * remind again. Nothing here is specific to one connector or one kind of job.
 */

/** How many items the list shows before it says "more". */
export const NEEDS_FIRST = 3;

/** One thing waiting for the person. */
export type NeedsItem = { id: string; title: string; summary?: string; handled?: 'done' | 'opened' | null; laterUntil?: number | null };

/** What the list holds: the items and the total count. */
export type NeedsListing = { items: NeedsItem[]; total: number };

/** Epoch seconds of the next 08:00 local time: before 05:00 it is today, otherwise tomorrow. */
export function laterUntil(now: Date): number {
	const hour = now.getHours();
	const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (hour < 5 ? 0 : 1), 8, 0, 0, 0);

	return Math.floor(next.getTime() / 1000);
}

/** The first NEEDS_FIRST items to show, and how many more there are. */
export function needsRow<T extends NeedsItem>(listing: { items: T[]; total: number } | null): { shown: T[]; more: number } {
	if (!listing || listing.items.length === 0) return { more: 0, shown: [] };

	return { more: Math.max(0, listing.total - NEEDS_FIRST), shown: listing.items.slice(0, NEEDS_FIRST) };
}
