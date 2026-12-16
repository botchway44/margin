import { parseBoardCommand, templateNote } from '#lib/utils/board/board-command.ts';
import { BOARD_SOURCE } from '#lib/utils/board/board-tools.ts';
import type { JsonObject } from '#lib/utils/board/json.ts';
import { effectiveSetting, parseStored } from '#lib/utils/connector-permissions.ts';
import { describe, expect, it } from 'vitest';

describe('/board and /interview', () => {
	it('reads the command and the template name', () => {
		expect(parseBoardCommand('/board')).toEqual({ command: 'board', template: null });
		expect(parseBoardCommand('/board flowchart')).toEqual({
			command: 'board',
			template: 'flowchart'
		});
		expect(parseBoardCommand('  /Interview   System-Design  ')).toEqual({
			command: 'interview',
			template: 'system-design'
		});
	});

	it('/interview alone is the generic interview', () => {
		expect(parseBoardCommand('/interview')).toEqual({
			command: 'interview',
			template: 'interview'
		});
	});

	it('anything else is not a board command, and a name that cannot be a template is refused', () => {
		for (const line of [
			'',
			'board',
			'/boards',
			'/board a b',
			'/board ../x',
			'/board a/b',
			'/interview -x',
			`/board ${'a'.repeat(41)}`,
			'/board\nflowchart x',
			'hello /board'
		]) {
			expect(parseBoardCommand(line)).toBeNull();
		}
	});

	it('the note holds the title and the prompt', () => {
		expect(templateNote({ prompt: 'Ask.', title: 'Flowchart' })).toBe(
			'Whiteboard template: Flowchart\n\nAsk.'
		);
	});
});

describe('board permissions in the page', () => {
	const stored = (over: JsonObject = {}, damaged = false) =>
		parseStored({ connectors: over, damaged });
	const level = (s: ReturnType<typeof stored>, tool: string) =>
		effectiveSetting(s, BOARD_SOURCE, tool, 'changes');

	it('board_show (it only opens the tab) is in the read group: Always allow, Blocked on its own or with the group, and it is not a change', () => {
		expect(level(stored(), 'board_show')).toBe('allow');
		expect(level(stored({ board: { defaults: 'added', groups: {}, known: {}, tools: { board_show: 'blocked' } } }), 'board_show')).toBe('blocked');
		expect(level(stored({ board: { defaults: 'added', groups: { reads: 'blocked' }, known: {}, tools: {} } }), 'board_show')).toBe('blocked');
		expect(level(stored({ board: { defaults: 'added', groups: { changes: 'blocked' }, known: {}, tools: {} } }), 'board_show')).toBe('allow');
	});

	it('board_hide (it only closes the tab; the drawing stays saved) is in the read group: Always allow, Blocked on its own or with the group, and it is not a change', () => {
		expect(level(stored(), 'board_hide')).toBe('allow');
		expect(level(stored({ board: { defaults: 'added', groups: {}, known: {}, tools: { board_hide: 'blocked' } } }), 'board_hide')).toBe('blocked');
		expect(level(stored({ board: { defaults: 'added', groups: { reads: 'blocked' }, known: {}, tools: {} } }), 'board_hide')).toBe('blocked');
		expect(level(stored({ board: { defaults: 'added', groups: { changes: 'blocked' }, known: {}, tools: {} } }), 'board_hide')).toBe('allow');
	});

	it('defaults: read and edit are Always allow, remove needs approval', () => {
		const s = stored();

		expect([level(s, 'board_read'), level(s, 'board_edit'), level(s, 'board_remove')]).toEqual([
			'allow',
			'allow',
			'ask'
		]);
	});

	it('the switch lets everything that is not Blocked run, and Blocked still wins', () => {
		const s = stored({
			board: {
				defaults: 'added',
				everything: true,
				groups: {},
				known: {},
				tools: { board_edit: 'blocked' }
			}
		});

		expect([level(s, 'board_read'), level(s, 'board_edit'), level(s, 'board_remove')]).toEqual([
			'allow',
			'blocked',
			'allow'
		]);
	});

	it("the switch is the board's and the browser's only", () => {
		const s = stored({
			'mcp-a': { defaults: 'added', everything: true, groups: {}, known: {}, tools: {} }
		});

		expect(effectiveSetting(s, 'mcp-a', 'make', 'changes')).toBe('ask');
	});

	it('blocking the read group blocks only reading; blocking the changes group blocks edit and remove', () => {
		const reads = stored({ board: { defaults: 'added', groups: { reads: 'blocked' }, known: {}, tools: {} } });
		const changes = stored({ board: { defaults: 'added', groups: { changes: 'blocked' }, known: {}, tools: {} } });
		const three = (s: ReturnType<typeof stored>) => [level(s, 'board_read'), level(s, 'board_edit'), level(s, 'board_remove')];

		expect(three(reads)).toEqual(['blocked', 'allow', 'ask']);
		expect(three(changes)).toEqual(['allow', 'blocked', 'blocked']);
	});

	it('a damaged file blocks all three', () => {
		const s = stored({}, true);

		expect([level(s, 'board_read'), level(s, 'board_edit'), level(s, 'board_remove')]).toEqual([
			'blocked',
			'blocked',
			'blocked'
		]);
	});
});
