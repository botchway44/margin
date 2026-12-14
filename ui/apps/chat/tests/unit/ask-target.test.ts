import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/index.ts';
import { askTarget } from '#lib/utils/ask/target.ts';
import { describe, expect, it } from 'vitest';

describe('where an asked-about thing goes', () => {
	it('inside a chat it goes to that chat and nothing opens', () => {
		expect(askTarget('abc')).toEqual({ key: 'abc', openNewChat: false });
	});

	it('anywhere else it goes to the new-chat composer and New chat opens', () => {
		expect(askTarget(undefined)).toEqual({ key: NEW_CHAT_DRAFT_KEY, openNewChat: true });
	});

	it('already on the new-chat page, New chat is not opened again (it would add a history entry per card)', () => {
		expect(askTarget(undefined, '/(chat)')).toEqual({ key: NEW_CHAT_DRAFT_KEY, openNewChat: false });
		expect(askTarget(undefined, '/projects/[id]')).toEqual({ key: NEW_CHAT_DRAFT_KEY, openNewChat: true });
	});
});
