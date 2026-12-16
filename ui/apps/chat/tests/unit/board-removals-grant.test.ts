// "Allow removals in this chat": the grant is per chat (the calling chat), memory only, ends with the chat, is never read when Blocked, and a call under it still looks at the board.
import flowchart from '../../../../../templates/board/flowchart/start.excalidraw?raw';
import { gateBoardCall } from '#lib/services/board-gate.ts';
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { boardRemovals } from '#lib/stores/board-removals.svelte.ts';
import { setLiveBoard } from '#lib/utils/board/board-live.ts';
import type { CallDecision } from '#lib/utils/connector-permissions.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface State {
	failReads: number;
	file: string;
	removeLevel: 'allow' | 'ask' | 'blocked';
	writes: string[];
}

const state = vi.hoisted((): State => ({ failReads: 0, file: '', removeLevel: 'ask', writes: [] }));

vi.mock('#lib/stores/connector-permissions.svelte.ts', () => ({
	connectorPermissions: { check: async () => state.removeLevel }
}));
vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => {
		if (state.failReads > 0) {
			state.failReads--;

			throw new Error('The store did not answer.');
		}

		return { setAside: false, text: state.file };
	},
	writeBoard: async (_chat: string, text: string) => {
		state.writes.push(text);
		state.file = text;
	}
}));

const run: CallDecision = { action: 'run' };
const ask: CallDecision = { action: 'ask' };
const clear = JSON.stringify({ clear: true });
const relabel = JSON.stringify({ operations: [{ id: 's2', label: '', op: 'relabel' }] });

let chat = '';
let n = 0;

beforeEach(() => {
	chat = `grant-${++n}`;
	state.file = flowchart;
	state.failReads = 0;
	state.removeLevel = 'ask';
	state.writes = [];
	setLiveBoard(chat, null);
	boardRemovals.keepOnly(null);
});

describe('the grant, per chat', () => {
	it('is kept for the chat that was given it and for no other, and ends with revoke or a switch', () => {
		boardRemovals.allow(chat);

		expect(boardRemovals.allowed(chat)).toBe(true);
		expect(boardRemovals.allowed('another-chat')).toBe(false);
		expect(boardRemovals.allowed(null)).toBe(false);

		boardRemovals.keepOnly('another-chat'); // the person went to another chat

		expect(boardRemovals.allowed(chat)).toBe(false);

		boardRemovals.allow(chat);
		boardRemovals.keepOnly(null); // a new chat

		expect(boardRemovals.allowed(chat)).toBe(false);

		boardRemovals.allow(chat);
		boardRemovals.keepOnly(chat); // the same chat stays

		expect(boardRemovals.allowed(chat)).toBe(true);
		boardRemovals.revoke(chat); // "Ask again"

		expect(boardRemovals.allowed(chat)).toBe(false);
	});

	it('is memory only: nothing is written to storage', () => {
		const setItem = vi.fn();

		vi.stubGlobal('localStorage', { setItem });
		vi.stubGlobal('sessionStorage', { setItem });
		boardRemovals.allow(chat);
		expect(setItem).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
});

describe('board_remove under the grant', () => {
	it('asks with the third button before the grant, and runs with no card after it', async () => {
		const before = await gateBoardCall('board_remove', clear, chat, ask);

		expect(before.call).toEqual(ask);
		expect(before.offersRemovals).toBe(true);

		boardRemovals.allow(chat);

		const after = await gateBoardCall('board_remove', clear, chat, ask);

		expect(after.call).toEqual(run);
		expect(after.offersRemovals).toBeUndefined();
	});

	it("another chat's call still asks", async () => {
		boardRemovals.allow(chat);

		expect((await gateBoardCall('board_remove', clear, 'someone-else', ask)).call).toEqual(ask);
	});

	it('Blocked wins: no card and the grant is not consulted', async () => {
		const refuse: CallDecision = { action: 'refuse', message: 'blocked' };
		const allowed = vi.spyOn(boardRemovals, 'allowed');

		boardRemovals.allow(chat);
		allowed.mockClear();

		expect((await gateBoardCall('board_remove', clear, chat, refuse)).call).toEqual(refuse);
		expect(allowed).not.toHaveBeenCalled();

		state.removeLevel = 'blocked'; // an edit of the person's own shapes at a Blocked board_remove

		expect((await gateBoardCall('board_edit', relabel, chat, run)).call.action).toBe('refuse');
		allowed.mockRestore();
	});

	it('a clear under the grant removes what is on the board when it runs, shapes drawn after the gate included', async () => {
		boardRemovals.allow(chat);

		const gate = await gateBoardCall('board_remove', clear, chat, ask);
		const parsed = JSON.parse(state.file);

		parsed.elements.push({ height: 10, id: 'late', type: 'rectangle', width: 10, x: 0, y: 0 });
		state.file = JSON.stringify(parsed);

		const out = await executeBoardTool('board_remove', clear, chat, { grant: gate.grant });
		const after: { elements: { id: string; isDeleted?: boolean }[] } = JSON.parse(state.file);

		expect(out.isError).toBe(false);
		expect(after.elements.find((e) => e.id === 'late')?.isDeleted).toBe(true);
		expect(after.elements.find((e) => e.id === 's1')?.isDeleted).toBe(true);
	});

	it('a board that cannot be looked at is never removed from, grant or not', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

		boardRemovals.allow(chat);

		const gate = await gateBoardCall('board_remove', clear, chat, ask);

		state.failReads = 1;
		state.file = '{not json';

		const out = await executeBoardTool('board_remove', clear, chat, { grant: gate.grant });

		expect(out.isError).toBe(true);
		expect(state.writes).toEqual([]);
		warn.mockRestore();
	});
});

describe('board_edit of the weaker kind under the grant', () => {
	it("changing the person's own shapes runs with no card, and the tool lets it, only under the grant", async () => {
		expect((await gateBoardCall('board_edit', relabel, chat, run)).call).toEqual(ask);
		// the same call with no grant at all still changes nothing of the person's
		expect((await executeBoardTool('board_edit', relabel, chat, {})).isError).toBe(true);

		boardRemovals.allow(chat);

		const gate = await gateBoardCall('board_edit', relabel, chat, run);

		expect(gate.call).toEqual(run);
		expect(gate.grant?.chatRemovals).toBe(true);
		expect((await executeBoardTool('board_edit', relabel, chat, { grant: gate.grant })).isError).toBe(false);
	});

	it('the card of an edit offers the button only when board_remove is what makes it ask', async () => {
		expect((await gateBoardCall('board_edit', relabel, chat, run)).offersRemovals).toBe(true);
		expect((await gateBoardCall('board_edit', relabel, chat, ask)).offersRemovals).toBeUndefined();
	});

	it('Always allow for board_remove has no card, so no button', async () => {
		state.removeLevel = 'allow';

		const gate = await gateBoardCall('board_edit', relabel, chat, run);

		expect(gate.call).toEqual(run);
		expect(gate.offersRemovals).toBeUndefined();
	});
});
