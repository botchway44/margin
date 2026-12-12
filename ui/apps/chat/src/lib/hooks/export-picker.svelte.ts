/**
 * The export picker's list (C-107): the chats a page at a time, found by name in the store, with each page's message counts from ONE store call.
 * Nothing here reads a chat's messages; "everything" is read once, at the end, by the picker's Export button.
 */
import { DatabaseService } from '#lib/services/database.service.ts';
import { getMessageCounts } from '#lib/services/message-counts.service.ts';
import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';

const PICKER_PAGE_SIZE = 50;

export function createExportPicker() {
	let search = '';

	const state = $state({ counts: new Map<string, number>() });
	const list = new InfiniteList<DatabaseConversation>(
		async (cursor) => {
			const page = await DatabaseService.getConversationsPage({
				cursor,
				limit: PICKER_PAGE_SIZE,
				q: search || undefined,
				scope: 'name'
			});
			// a count that cannot be read leaves its cell blank; it never stops the list
			const counts = await getMessageCounts(page.items.map((conv) => conv.id)).catch(() => new Map<string, number>());

			state.counts = new Map([...state.counts, ...counts]);

			return page;
		},
		(conv) => conv.id,
		(conv) => conv.lastModified
	);

	return {
		list,
		get counts() {
			return state.counts;
		},
		/** the first page, from the top, with no search */
		async open(): Promise<void> {
			search = '';
			state.counts = new Map();
			await list.loadFirst();
		},
		/** the same list, filtered by name in the store */
		find(text: string): void {
			search = text.trim();
			void list.loadFirst();
		}
	};
}
