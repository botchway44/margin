import { startBoard } from '#lib/services/board-start.service.ts';
import type { ChatFormCommand } from '#lib/types/index.ts';
import { getChatCommands, matchCommands } from '#lib/utils/chat-commands.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
	active: null as { id: string } | null,
	boardChat: null as string | null,
	created: [] as unknown[],
	opened: [] as (string | null)[]
}));

vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: {
		get boardChat() {
			return app.boardChat;
		},
		openBoard: () => app.opened.push(app.boardChat)
	}
}));
vi.mock('#lib/stores/conversations/index.svelte.ts', () => ({
	conversationsStore: {
		get activeConversation() {
			return app.active;
		},
		// as the real one does: the side panel moves to the new chat before it returns
		createConversation: async (_name?: string, draft?: unknown) => {
			app.created.push(draft);
			app.active = { id: 'new-1' };
			app.boardChat = 'new-1';

			return 'new-1';
		}
	}
}));
vi.mock('#lib/services/board-template.service.ts', () => ({
	addTemplateNote: async () => undefined,
	readBoardTemplate: async () => ({ layout: null })
}));

beforeEach(() => {
	app.active = null;
	app.boardChat = null;
	app.created = [];
	app.opened = [];
});

describe('/board on a new chat', () => {
	it('makes the chat, keeps the words still in the box, and opens its board', async () => {
		await startBoard('', { files: [], message: 'about attention' });

		expect(app.created).toEqual([{ files: [], message: 'about attention' }]);
		expect(app.opened).toEqual(['new-1']);
	});

	it('makes no second chat when there is one', async () => {
		app.active = { id: 'c1' };
		app.boardChat = 'c1';
		await startBoard('');

		expect(app.created).toEqual([]);
		expect(app.opened).toEqual(['c1']);
	});
});

describe('the command list', () => {
	const commands = (canOpenBoard: boolean): ChatFormCommand[] =>
		getChatCommands({
			boardTemplates: () => [],
			canCompact: () => false,
			canEditSystemMessage: () => true,
			canOpenBoard: () => canOpenBoard,
			hasCwdTools: () => true,
			hasPrompts: () => false,
			showModelSelector: true
		});

	// /interview's words contain "board": with /board greyed out, Enter used to run /interview
	it('offers only the command typed when that command is greyed out', () => {
		expect(matchCommands(commands(false), 'board').map((c) => c.name)).toEqual(['board']);
		expect(matchCommands(commands(false), 'compact').map((c) => c.name)).toEqual(['compact']);
	});

	it('searches names, words and descriptions otherwise', () => {
		expect(matchCommands(commands(true), 'board').map((c) => c.name)).toEqual([
			'board',
			'interview'
		]);
		expect(matchCommands(commands(false), 'boar').map((c) => c.name)).toContain('interview');
	});
});
