/**
 * How the sidebar's conversation list is read: the newest page, and on the first page also every pinned chat and
 * every chat in a group, so a Pinned or group section is whole even when its chats are older than the page.
 * Later pages are only the next older chats.
 */
import type { Page } from '#lib/utils/infinite-list.svelte.ts';
import { DatabaseService } from './database.service';

export const CONVERSATION_PAGE_SIZE = 50;

/** Pinned and grouped chats are few and chosen by the person; the store never gives more than its maximum a request. */
const EXTRAS_LIMIT = 200;

export async function loadConversationPage(cursor: string | null): Promise<Page<DatabaseConversation>> {
	const base = { limit: CONVERSATION_PAGE_SIZE, runs: false };

	if (cursor) return DatabaseService.getConversationsPage({ ...base, cursor });

	const [first, pinned, grouped] = await Promise.all([
		DatabaseService.getConversationsPage(base),
		DatabaseService.getConversationsPage({ limit: EXTRAS_LIMIT, only: 'pinned', runs: false }),
		DatabaseService.getConversationsPage({ limit: EXTRAS_LIMIT, only: 'grouped', runs: false })
	]);
	const have = new Set(first.items.map((c) => c.id));
	const extras = [...pinned.items, ...grouped.items].filter((c) => {
		if (have.has(c.id)) return false;

		have.add(c.id);

		return true;
	});

	return { ...first, items: [...first.items, ...extras].sort((a, b) => b.lastModified - a.lastModified) };
}
