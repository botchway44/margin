/**
 * How the sidebar's conversation list is read: the newest page, and on the first page also every pinned chat and
 * every chat in a group, so a Pinned or group section is whole even when its chats are older than the page.
 * Later pages are only the next older chats.
 */
import { DatabaseService } from './database.service';
import type { Page } from '#lib/utils/infinite-list.svelte.ts';

export const CONVERSATION_PAGE_SIZE = 50;

/** Pinned and grouped chats are chosen by the person, so a section is read whole; the store gives at most 200 a request, so this is one page each unless there are more. */
const EXTRAS_LIMIT = 200;

/**
 * Every chat of one section (pinned, or in a group): the first page, then each next page by its cursor.
 * There is no upper bound on the pages. That is fine for pinned: a person pins chats by hand, so the section stays small, and it is
 * the section the person asked to see whole. Groups are nearly always empty now that the groups-to-projects migration strips groupId.
 */
async function wholeSection(only: 'pinned' | 'grouped'): Promise<DatabaseConversation[]> {
	const items: DatabaseConversation[] = [];

	let cursor: string | null = null;

	do {
		const page: Page<DatabaseConversation> = await DatabaseService.getConversationsPage({
			cursor,
			limit: EXTRAS_LIMIT,
			only,
			runs: false
		});

		items.push(...page.items);
		cursor = page.hasMore ? page.nextCursor : null;
	} while (cursor);

	return items;
}

export async function loadConversationPage(
	cursor: string | null
): Promise<Page<DatabaseConversation>> {
	const base = { limit: CONVERSATION_PAGE_SIZE, runs: false };

	if (cursor) return DatabaseService.getConversationsPage({ ...base, cursor });

	const [first, pinned, grouped] = await Promise.all([
		DatabaseService.getConversationsPage(base),
		wholeSection('pinned'),
		wholeSection('grouped')
	]);
	const have = new Set(first.items.map((c) => c.id));
	const extras = [...pinned, ...grouped].filter((c) => {
		if (have.has(c.id)) return false;

		have.add(c.id);

		return true;
	});

	return {
		...first,
		items: [...first.items, ...extras].sort((a, b) => b.lastModified - a.lastModified)
	};
}
