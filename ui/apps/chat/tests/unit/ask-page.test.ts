// Review of #662: only a CHAT page is a chat. A project, a schedule, a model, a connector, a task or a memory page also has an `id`; asking there goes to the new chat.
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/index.ts';
import { ROUTES } from '#lib/constants/routes.constants.ts';
import { askTarget, chatIdOnPage } from '#lib/utils/ask/target.ts';
import { describe, expect, it } from 'vitest';

describe('which page is a chat', () => {
	it('the chat route gives its id', () => {
		expect(chatIdOnPage(ROUTES.CHAT, 'abc')).toBe('abc');
	});

	it.each([
		['/projects/[id]', 'p1'],
		['/scheduled/[id]', 's1'],
		['/models/[id]', 'm1'],
		['/connectors/[id]', 'c1'],
		['/tasks/[id]', 't1'],
		['/memory/chat/[id]', 'x1']
	])('%s has an id and is not a chat', (route, id) => {
		expect(chatIdOnPage(route, id)).toBeUndefined();
		expect(askTarget(chatIdOnPage(route, id))).toEqual({ key: NEW_CHAT_DRAFT_KEY, openNewChat: true });
	});

	it('the new chat page and a page with no route are not a chat', () => {
		expect(chatIdOnPage('/(chat)', undefined)).toBeUndefined();
		expect(chatIdOnPage(null, 'abc')).toBeUndefined();
	});
});
