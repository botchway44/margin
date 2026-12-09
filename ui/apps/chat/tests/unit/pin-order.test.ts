import { describe, expect, it } from 'vitest';
import { buildConversationTree } from '#lib/utils/conversation-utils.ts';
import { PINNED_SECTION_PREVIEW } from '#lib/constants/ui.constants.ts';

function conv(id: string, lastModified: number, extra: Partial<DatabaseConversation> = {}): DatabaseConversation {
	return { currNode: '', id, lastModified, name: id, ...extra };
}

describe('pinned order', () => {
	it('lists the most recently PINNED chat first, whatever its own age', () => {
		const tree = buildConversationTree([
			conv('old-pinned-first', 10, { pinned: true, pinnedAt: 100 }),
			conv('fresh', 5000),
			conv('ancient-pinned-last', 1, { pinned: true, pinnedAt: 900 }),
			conv('mid-pinned', 3000, { pinned: true, pinnedAt: 500 })
		]);

		expect(tree.map((t) => t.conversation.id).slice(0, 3)).toEqual(['ancient-pinned-last', 'mid-pinned', 'old-pinned-first']);
		expect(tree[3].conversation.id).toBe('fresh');
	});

	it('a chat pinned before pins were timed falls back to its own recency, after the timed ones', () => {
		const tree = buildConversationTree([
			conv('legacy-a', 200, { pinned: true }),
			conv('legacy-b', 300, { pinned: true }),
			conv('timed', 1, { pinned: true, pinnedAt: 50 })
		]);

		expect(tree.map((t) => t.conversation.id)).toEqual(['timed', 'legacy-b', 'legacy-a']);
	});

	it('the Pinned section never hides a pinned chat behind Show more', () => {
		expect(PINNED_SECTION_PREVIEW).toBe(Infinity);
	});
});
