import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: {
		bulkToggleConversationPins: vi.fn(),
		getConversation: vi.fn(),
		toggleConversationPin: vi.fn(),
		updateConversation: vi.fn()
	}
}));

import { DatabaseService } from '#lib/services/database.service.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';

const toggle = vi.mocked(DatabaseService.toggleConversationPin);

describe('pinning keeps WHEN a chat was pinned, so the newest pin leads', () => {
	beforeEach(() => {
		conversationsStore.conversations = [
			{ currNode: '', id: 'a', lastModified: 1, name: 'a' },
			{ currNode: '', id: 'b', lastModified: 2, name: 'b' }
		];
		toggle.mockReset();
	});

	it('hands the store its own clock to the database and shows the same time at once', async () => {
		toggle.mockImplementation(async () => true);
		const before = Date.now();

		expect(await conversationsStore.toggleConversationPin('a')).toBe(true);

		const [, at] = toggle.mock.calls[0];
		const a = conversationsStore.conversations.find((c) => c.id === 'a');

		expect(at).toBeGreaterThanOrEqual(before);
		expect(a?.pinned).toBe(true);
		expect(a?.pinnedAt).toBe(at);
	});

	it('unpinning clears the pin and leaves no stale time to lead the section', async () => {
		toggle.mockImplementation(async () => false);
		conversationsStore.conversations[0] = { ...conversationsStore.conversations[0], pinned: true, pinnedAt: 5 };

		expect(await conversationsStore.toggleConversationPin('a')).toBe(false);

		const a = conversationsStore.conversations.find((c) => c.id === 'a');

		expect(a?.pinned).toBe(false);
		expect(a?.pinnedAt).toBeUndefined();
	});
});
