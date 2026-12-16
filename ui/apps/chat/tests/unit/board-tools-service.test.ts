import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import {
	executeBoardTool,
	noteBoardChat,
	removalQuestionFor
} from '#lib/services/board-tools.service.ts';
import { feedbackItem } from '#lib/utils/board/board-feedback.ts';
import { hasBoard, setLiveBoard } from '#lib/utils/board/board-live.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ reads: [] as (string | null)[], writes: [] as string[] }));

vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => ({ setAside: false, text: store.reads[0] ?? null }),
	writeBoard: async (_chat: string, text: string) => {
		store.writes.push(text);
	}
}));

const call = (name: string, args: object, chat: string | null = 'c1') =>
	executeBoardTool(name, JSON.stringify(args), chat);

beforeEach(() => {
	store.reads = [flowchart];
	store.writes = [];
	setLiveBoard('c1', null);
});

describe('board tools on a board that is not open (through the store)', () => {
	it('board_read gives the fenced text of the saved board', async () => {
		const out = await call('board_read', {});

		expect(out.isError).toBe(false);
		expect(out.content).toContain('The board has');
		expect(out.content).toContain('Start');
	});

	it('board_edit saves the whole file with the new element and keeps the rest of the file', async () => {
		const out = await call('board_edit', {
			operations: [{ id: 'api', kind: 'box', label: 'API', op: 'add', x: 400, y: 0 }]
		});

		expect(out.isError).toBe(false);
		expect(out.content).toContain('added box api');
		expect(store.writes).toHaveLength(1);
		expect(JSON.parse(store.writes[0]).type).toBe('excalidraw');
		expect(store.writes[0]).toContain('"api"');
		expect(store.writes[0]).toContain('"by":"model"');
	});

	it('a board_edit with only bad operations writes nothing and says why', async () => {
		const out = await call('board_edit', { operations: [{ op: 'explode' }] });

		expect(out.isError).toBe(true);
		expect(store.writes).toHaveLength(0);
	});

	it('board_remove marks the shape deleted in the saved file', async () => {
		const out = await call('board_remove', { ids: ['s1'] });

		expect(out.isError).toBe(false);
		expect(store.writes).toHaveLength(1);
		expect(
			JSON.parse(store.writes[0]).elements.find((e: { id: string }) => e.id === 's1').isDeleted
		).toBe(true);
	});

	it('board_remove of an id that is not there changes nothing', async () => {
		const out = await call('board_remove', { ids: ['nope'] });

		expect(out.isError).toBe(true);
		expect(store.writes).toHaveLength(0);
	});

	it('refuses with no chat, with arguments that are not JSON, and for an unknown name', async () => {
		expect((await call('board_read', {}, null)).isError).toBe(true);
		expect((await executeBoardTool('board_read', '{not json', 'c1')).isError).toBe(true);
		expect((await call('board_dance', {})).isError).toBe(true);
	});

	it('a saved file that is not a board is reported in words, never thrown', async () => {
		store.reads = ['{"hello": 1}'];

		const out = await call('board_read', {});

		expect(out.isError).toBe(true);
		expect(out.content).toContain('no list of elements');
	});
});

describe('board tools on a board that is open (through the drawing)', () => {
	it('board_edit replaces the open scene and writes nothing to the store itself', async () => {
		const replaced: string[] = [];

		setLiveBoard('c1', {
			elementsText: () => JSON.stringify(JSON.parse(flowchart).elements),
			replaceElements: (text) => replaced.push(text)
		});

		const out = await executeBoardTool(
			'board_edit',
			JSON.stringify({ operations: [{ id: 's1', op: 'move', x: 5, y: 6 }] }),
			'c1',
			{ grant: { editIds: ['s1', 's1t', 'ar1'] } } // s1 (its label and arrow move with it) is the person's: it moves only with a grant from an approval card
		);

		expect(out.isError).toBe(false);
		expect(replaced).toHaveLength(1);
		expect(store.writes).toHaveLength(0);
	});

	it('board_read sees what is drawn now, not the saved file', async () => {
		setLiveBoard('c1', { elementsText: () => '[]', replaceElements: () => undefined });

		expect((await call('board_read', {})).content).toContain('nothing drawn yet');
	});
});

describe('the approval question and the chat having a board', () => {
	it("names what would go, in the person's words", async () => {
		const question = await removalQuestionFor('c1', JSON.stringify({ ids: ['s1'] }));

		expect(question).toMatch(/^Remove 1 shape from this chat's board: ".*"\?$/);
		expect(await removalQuestionFor('c1', JSON.stringify({ clear: true }))).toMatch(
			/^Clear the whole board \(\d+ shapes\)\?$/
		);
	});

	it('has no question for arguments that cannot run, or for no chat', async () => {
		expect(await removalQuestionFor('c1', '{}')).toBeNull();
		expect(await removalQuestionFor(null, JSON.stringify({ clear: true }))).toBeNull();
	});

	it('a chat has a board once its file is saved or its tab is open', async () => {
		expect(hasBoard('c2')).toBe(false);

		store.reads = [null];
		await noteBoardChat('c2');

		expect(hasBoard('c2')).toBe(false);

		store.reads = [flowchart];
		await noteBoardChat('c2');

		expect(hasBoard('c2')).toBe(true);
	});
});

describe('the Get feedback card', () => {
	it('says how much is drawn and where to read it', () => {
		const blocked = feedbackItem('[]', 'y', true);

		expect(blocked.comment).toContain('blocked');
		expect(blocked.comment).toContain('unblock');

		const item = feedbackItem(JSON.stringify(JSON.parse(flowchart).elements), 'x');

		expect(item.quote).toMatch(/^Board: \d+ /);
		expect(item.quote).not.toContain('board_read'); // an instruction never sits inside the untrusted card
		expect(item.comment).toContain('board_read');
		expect(item.kind).toBe('file');
		expect(item.source.title).toBe('Board');
	});
});
