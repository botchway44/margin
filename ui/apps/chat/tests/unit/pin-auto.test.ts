// Pins P4 (docs/plans/pins.md section 6, C-198): what the app sends after a reply (only the latest turn, clipped), how it reads the store's answer
// (field by field, a malformed pin is left out), and what the quiet line under the reply says. The rules themselves are the store's (store/tests/pins/test_autopins.py).
import {
	autoWords,
	OBSERVE_CONTENT_MAX,
	OBSERVE_MESSAGES_MAX,
	parseObserve,
	turnMessages
} from '#lib/utils/pin-auto.ts';
import { stripInvisible } from '#lib/utils/pins-block.ts';
import { describe, expect, it } from 'vitest';

const msg = (id: string, role: string, content: string, extra: Record<string, unknown> = {}) => ({
	content,
	id,
	role,
	timestamp: 1,
	...extra
});
const pin = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
	from: 'you',
	id,
	kind: 'auto',
	label: null,
	text,
	tool: null,
	...extra
});

describe('turnMessages', () => {
	it('sends the latest turn only: from the last real user message to the end', () => {
		const sent = turnMessages([
			msg('r', 'system', ''),
			msg('u1', 'user', 'first'),
			msg('a1', 'assistant', 'one'),
			msg('u2', 'user', 'second'),
			msg('a2', 'assistant', '', { toolCalls: '[{"id":"c"}]' }),
			msg('t2', 'tool', 'result', { toolCallId: 'c' }),
			msg('a3', 'assistant', 'done')
		]);

		expect(sent.map((m) => m.id)).toEqual(['u2', 'a2', 't2', 'a3']);
		expect(sent[1]?.toolCalls).toBe('[{"id":"c"}]');
		expect(sent[2]?.toolCallId).toBe('c');
	});

	it('skips a synthetic user message (a note the app wrote, not the person)', () => {
		const sent = turnMessages([
			msg('u1', 'user', 'real'),
			msg('a1', 'assistant', 'ok'),
			msg('s1', 'user', 'summary', { isSynthetic: true }),
			msg('a2', 'assistant', 'fine')
		]);

		expect(sent.map((m) => m.id)).toEqual(['u1', 'a1', 's1', 'a2']);
	});

	it('clips every message and the count, newest kept', () => {
		const long = 'x'.repeat(OBSERVE_CONTENT_MAX + 500);
		const many = Array.from({ length: OBSERVE_MESSAGES_MAX + 20 }, (_, i) =>
			msg(`t${i}`, 'tool', long, { toolCallId: `c${i}` })
		);
		const sent = turnMessages([msg('u', 'user', 'go'), msg('a', 'assistant', 'x'), ...many]);

		expect(sent.length).toBe(OBSERVE_MESSAGES_MAX);
		expect(sent[0]?.id).toBe('u');
		expect(sent.every((m) => m.content.length <= OBSERVE_CONTENT_MAX)).toBe(true);
	});

	it('a turn longer than the limit keeps the person message and the NEWEST messages, so the reply is never cut off', () => {
		const many = Array.from({ length: OBSERVE_MESSAGES_MAX + 20 }, (_, i) =>
			msg(`t${i}`, 'tool', 'x', { toolCallId: `c${i}` })
		);
		const sent = turnMessages([msg('u', 'user', 'go'), ...many, msg('last', 'assistant', 'done')]);

		expect(sent.length).toBe(OBSERVE_MESSAGES_MAX);
		expect(sent[0]?.id).toBe('u');
		expect(sent.at(-1)?.id).toBe('last');
	});

	it('the whole request stays under the store limit (600,000 bytes) even in 3-byte characters', () => {
		const wide = '\u20ac'.repeat(OBSERVE_CONTENT_MAX + 10);
		const sent = turnMessages([
			msg('u', 'user', wide),
			...Array.from({ length: OBSERVE_MESSAGES_MAX + 5 }, (_, i) => msg(`t${i}`, 'tool', wide))
		]);

		expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThan(600_000);
	});

	it('sends nothing when there is no user message', () => {
		expect(turnMessages([msg('a', 'assistant', 'hi')])).toEqual([]);
	});
});

describe('parseObserve', () => {
	it('reads the pins made, what they replace, what they differ from and the move to Older pins', () => {
		const out = parseObserve({
			full: [],
			made: [
				{
					differsFrom: ['My budget is 4000'],
					pin: pin('p3', 'Actually the budget is 5000', { ref: { msg: 'm9' } }),
					replaces: []
				},
				{
					differsFrom: [],
					pin: pin('p4', 'Error E-4471 from read_file', {
						from: 'tool',
						label: 'seen in a tool result',
						tool: 'read_file'
					}),
					replaces: ['Error E-1 from read_file']
				}
			],
			movedToOlder: 1,
			skipped: null
		});

		expect(out.items.map((i) => i.id)).toEqual(['p3', 'p4']);
		expect(out.items[0]).toMatchObject({ differs: ['My budget is 4000'], msg: 'm9' });
		expect(out.items[1]).toMatchObject({
			label: 'seen in a tool result',
			replaces: ['Error E-1 from read_file']
		});
		expect(out.moved).toBe(1);
	});

	it('leaves out a malformed pin and tolerates garbage', () => {
		expect(
			parseObserve({ made: [{ pin: { id: 3 } }, { pin: pin('p1', 'ok') }] }).items.length
		).toBe(1);
		expect(parseObserve(null)).toEqual({ full: [], items: [], moved: 0, skipped: null });
		expect(parseObserve({ full: [1, 'a'], made: 'no', movedToOlder: 'x' })).toEqual({
			full: ['a'],
			items: [],
			moved: 0,
			skipped: null
		});
	});
});

describe('autoWords (the quiet line under the reply)', () => {
	const item = (text: string, extra: Record<string, unknown> = {}) => ({
		differs: [],
		from: 'you' as const,
		id: 'p1',
		label: null,
		msg: null,
		replaces: [],
		text,
		tool: null,
		...extra
	});

	it('one pin says what it is, in its own words', () => {
		expect(autoWords({ full: [], items: [item('My budget is 4000')], moved: 0 })).toEqual({
			note: null,
			text: 'My budget is 4000',
			word: 'Pinned'
		});
	});

	it('a tool pin says it came from a tool result', () => {
		const words = autoWords({
			full: [],
			items: [
				item('Error E-4471 from read_file', { from: 'tool', label: 'seen in a tool result' })
			],
			moved: 0
		});

		expect(words.text).toBe('Error E-4471 from read_file (from a tool result)');
	});

	it('says what it replaces, what it differs from, and the older pin that moved', () => {
		const words = autoWords({
			full: [],
			items: [
				item('Launch is 3 March', {
					differs: ['Launch is 1 March'],
					replaces: ['Launch is 28 February']
				})
			],
			moved: 1
		});

		expect(words.note).toBe(
			'replaces: Launch is 28 February · differs from your pin: Launch is 1 March · 1 older pin moved to Memory'
		);
	});

	it('two or more pins are counted, not listed', () => {
		const words = autoWords({
			full: [],
			items: [item('a b c d'), item('e f g h', { id: 'p2' })],
			moved: 2
		});

		expect(words).toEqual({
			note: '2 older pins moved to Memory',
			text: null,
			word: 'Pinned 2 things'
		});
	});

	it('a pin an outside writer made says that the words left this computer', () => {
		const one = autoWords({
			external: 'claude',
			full: [],
			items: [item('My lease ends in April.')],
			moved: 0
		});

		expect(one.note).toBe('written by claude: your words left this computer');
		expect(
			autoWords({ full: [], items: [item('My lease ends in April.')], moved: 0 }).note
		).toBeNull();
		expect(parseObserve({ external: 'claude', made: [] }).external).toBe('claude');
		expect(parseObserve({ external: 5, made: [] })).not.toHaveProperty('external');
	});

	it('a full list says so and what was not pinned', () => {
		expect(autoWords({ full: ['My budget is 4000'], items: [], moved: 0 })).toEqual({
			note: 'Unpin one to make room.',
			text: 'My budget is 4000',
			word: 'Pins are full, not pinned'
		});
	});
});

describe('/autopins', () => {
	it('is a command that takes on or off and is always available', async () => {
		const { getChatCommands } = await import('#lib/utils/chat-commands.ts');
		const options = {
			canCompact: () => true,
			canEditSystemMessage: () => true,
			canOpenBoard: () => true,
			hasCwdTools: () => true,
			hasPrompts: () => true,
			showModelSelector: false
		};
		const found = getChatCommands(options).find((c) => c.name === 'autopins');

		expect(found).toMatchObject({ action: 'autopins', disabled: false, takesArgument: true });
	}, 30_000);
});

describe('invisible filler characters', () => {
	it.each(['\u3164', '\u115f', '\u1160', '\uffa0', '\u034f', '\u2800', '\u{1d173}'])(
		'%s is stripped from a pin',
		(hidden) => {
			expect(stripInvisible(`vis${hidden}ible`)).toBe('visible');
		}
	);
});
