// The panel's per-chat records (docs/plans/per-chat-panel.md): saved, read back, capped, and never trusting a damaged file.
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { type ChatPanel, cleanPanel, isClean, MAX_CHATS, parsePanels, remember, serializePanels } from '#lib/stores/panel-by-chat.ts';
import { describe, expect, it } from 'vitest';

const open = (file: string | null = null): ChatPanel => ({ ...cleanPanel(), file, open: true, tab: 'browser' });

describe('the panel records', () => {
	it('round-trips what was saved, in the same order', () => {
		const map = new Map<string, ChatPanel>();

		map.set('a', { file: '/work/a.pdf', open: true, page: 4, scroll: null, tab: 'files' });
		map.set('b', { file: '/work/b.txt', open: false, page: null, scroll: 120, tab: 'logs' });

		const back = parsePanels(serializePanels(map));

		expect([...back]).toEqual([...map]);
	});

	it('never writes the new-chat page: it has no chat to belong to', () => {
		const map = new Map<string, ChatPanel>([[NEW_CHAT_DRAFT_KEY, open()], ['a', open()]]);

		expect([...parsePanels(serializePanels(map)).keys()]).toEqual(['a']);
	});

	it('drops the oldest past 200 chats and keeps the newest', () => {
		const map = new Map<string, ChatPanel>();

		for (let i = 0; i < MAX_CHATS + 5; i++) remember(map, `c${i}`, open());

		expect(map.size).toBe(MAX_CHATS);
		expect(map.has('c0')).toBe(false);
		expect(map.has('c4')).toBe(false);
		expect(map.has('c5')).toBe(true);
		expect(map.has(`c${MAX_CHATS + 4}`)).toBe(true);
	});

	it('moves a chat that is used again to the newest end', () => {
		const map = new Map<string, ChatPanel>();

		remember(map, 'a', open());
		remember(map, 'b', open());
		remember(map, 'a', open());

		expect([...map.keys()]).toEqual(['b', 'a']);
	});

	it('reads damaged text as nothing, and a damaged entry as nothing', () => {
		expect(parsePanels('{not json').size).toBe(0);
		expect(parsePanels(null).size).toBe(0);
		expect(parsePanels('{"chats": 5}').size).toBe(0);

		const some = parsePanels(JSON.stringify({ chats: [5, null, { key: '' }, { key: 'ok', tab: 'nope', open: 'yes', page: -3, file: '/x' }] }));

		expect([...some]).toEqual([['ok', { file: '/x', open: false, page: null, scroll: null, tab: 'files' }]]);
	});

	it('keeps no page or scroll for a chat with no file', () => {
		const some = parsePanels(JSON.stringify({ chats: [{ key: 'a', open: true, page: 3, scroll: 9 }] }));

		expect(some.get('a')?.page).toBeNull();
		expect(some.get('a')?.scroll).toBeNull();
	});

	it('calls a closed Files list with nothing open clean', () => {
		expect(isClean(cleanPanel())).toBe(true);
		expect(isClean(open())).toBe(false);
		expect(isClean({ ...cleanPanel(), file: '/work/a' })).toBe(false);
	});
});
