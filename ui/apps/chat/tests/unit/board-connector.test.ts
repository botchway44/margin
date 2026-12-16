import { STORE_CONNECTORS } from './connectors-fixture.ts';
import { jobCanUse } from '#lib/utils/connectors.ts';
import { describe, expect, it } from 'vitest';

describe('the Whiteboard connector in the lists', () => {
	const board = STORE_CONNECTORS.find((c) => c.id === 'board');

	it('has a clear name and a plain description (this is the store\'s own list)', () => {
		expect(board?.label).toBe('Whiteboard');
		expect(board?.description).toMatch(/^Lets the assistant read what you draw/);
		expect(board?.tools).toEqual(['board_edit', 'board_hide', 'board_read', 'board_remove', 'board_show']);
	});

	it('is not offered to a scheduled task, because all four tools work in a chat only; every other connector still is', () => {
		expect(board && jobCanUse(board)).toBe(false);

		for (const connector of STORE_CONNECTORS.filter((c) => c.id !== 'board')) expect(jobCanUse(connector)).toBe(true);
	});
});
