import { ROUTES } from '#lib/constants/routes.constants.ts';
import { parsePinsPage, type PinRecord } from '#lib/services/pins-page.service.ts';
import {
	olderPinsLine,
	pinCountLine,
	pinFromWords,
	pinKindWords,
	pinSourceLine
} from '#lib/utils/memory-pins.ts';
import { diffPins } from '#lib/utils/pins-block.ts';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Pins slice P5 (docs/plans/pins.md section 8): the Pins section of a chat's Memory page, a pin's own page, the edit page and the older pins page. */
const ROOT = join(import.meta.dirname, '../..');
const MEMORY = join(ROOT, 'src/lib/components/app/memory');
const source = (name: string) => readFileSync(join(MEMORY, name), 'utf8');
const record = (more: Partial<PinRecord> = {}): PinRecord => ({
	edited: false,
	from: 'you',
	id: 'p1',
	kind: 'hand',
	legacy: false,
	msg: null,
	quote: null,
	status: 'active',
	t: 1765290120000,
	text: 'The budget is 48,500 cedis.',
	tool: null,
	...more
});

describe('what a pin row says', () => {
	it('says who made the pin in words (the shape is the icon, never the only cue)', () => {
		expect(pinKindWords('hand')).toBe('You pinned');
		expect(pinKindWords('auto')).toBe('Pinned as we went');
	});

	it('says where the words came from in plain words, naming the tool', () => {
		expect(pinFromWords({ from: 'you', tool: null })).toBe('your words');
		expect(pinFromWords({ from: 'assistant', tool: null })).toBe('an answer');
		expect(pinFromWords({ from: 'tool', tool: 'sandbox_run' })).toBe('a tool result (sandbox_run)');
		expect(pinFromWords({ from: 'tool', tool: null })).toBe('a tool result');
		expect(pinFromWords({ from: 'run', tool: null })).toBe('a run');
		expect(pinFromWords({ from: 'web', tool: null })).toBe('a web page');
	});

	it('is one short line: the maker, and where it came from only when it is not the person', () => {
		const when = new Date(1765290120000).toLocaleString([], {
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			month: 'short',
			weekday: 'short'
		});

		expect(pinSourceLine(record())).toBe(`You pinned · ${when}`);
		expect(pinSourceLine(record({ from: 'tool', tool: 'sandbox_run' }))).toBe(
			`You pinned · from a tool result (sandbox_run) · ${when}`
		);
		expect(pinSourceLine(record({ from: 'tool', kind: 'auto' }))).toBe(
			`Pinned as we went · from a tool result · ${when}`
		);
		expect(pinSourceLine(record({ edited: true }))).toBe(`You pinned · edited · ${when}`);
		expect(pinSourceLine(record({ legacy: true, t: 0 }))).toBe(
			'You pinned · before pins kept links'
		);
	});

	it('counts the way the store does: N of the most, and older pins by number', () => {
		expect(pinCountLine(12, 30)).toBe('12 of 30');
		expect(pinCountLine(0, 30)).toBe('0 of 30');
		expect(olderPinsLine(4)).toBe('Older pins (4)');
	});
});

describe('reading the store answer', () => {
	it('keeps the counts and the pins as the store gave them, and leaves out a pin that is not well formed', () => {
		const page = parsePinsPage({
			counts: { active: 2, max: 30, older: 1 },
			older: [record({ id: 'p9', kind: 'auto', status: 'older' })],
			pins: [record(), record({ id: 'p2', text: 'second' }), { id: 'p3' }, null]
		});

		expect(page.pins.map((p) => p.id)).toEqual(['p1', 'p2']);
		expect(page.older.map((p) => p.id)).toEqual(['p9']);
		expect(page.counts).toMatchObject({ active: 2, max: 30, older: 1 });
		expect(page.pins[0]).toMatchObject({
			edited: false,
			kind: 'hand',
			status: 'active',
			t: 1765290120000
		});
	});

	it('answers an empty, unreadable reply with nothing, never with a guess', () => {
		expect(parsePinsPage(null).pins).toEqual([]);
		expect(parsePinsPage('x').older).toEqual([]);
		expect(parsePinsPage({}).counts.active).toBe(0);
	});

	it('reads the ladder: in a project or not, and where each pin is already kept (anything else is left out)', () => {
		const page = parsePinsPage({
			ladder: { kept: { p1: ['project', 'me', 'elsewhere'], p2: 'me' }, project: true },
			pins: [record()]
		});

		expect(page.ladder).toEqual({ kept: { p1: ['project', 'me'] }, project: true });
		expect(parsePinsPage({ pins: [] }).ladder).toEqual({ kept: {}, project: false });
		expect(parsePinsPage({ ladder: { project: 'yes' } }).ladder.project).toBe(false);
	});
});

describe('a pin that was edited is told to the model', () => {
	it('is one removed and one added in the next note, so the held block is never left with the old words', () => {
		const before = [
			{ from: 'you' as const, id: 'p1', kind: 'hand' as const, text: 'old words', tool: null }
		];
		const after = [{ ...before[0], text: 'new words' }];
		const change = diffPins(before, after);

		expect(change.added.map((p) => p.text)).toEqual(['new words']);
		expect(change.removed.map((p) => p.text)).toEqual(['old words']);
		expect(diffPins(before, before)).toEqual({ added: [], removed: [] });
	});
});

describe('the pages keep the design rules', () => {
	it('has every route, each a real file', () => {
		for (const route of [ROUTES.MEMORY_PIN, ROUTES.MEMORY_PIN_EDIT, ROUTES.MEMORY_OLDER_PINS]) {
			expect(statSync(join(ROOT, 'src/routes', route, '+page.svelte')).isFile(), route).toBe(true);
			expect(statSync(join(ROOT, 'src/routes', route, '+page.ts')).isFile(), route).toBe(true);
		}
	});

	it('lists pins as rows that open their own page, with no expansion', () => {
		const chat = source('MemoryChat.svelte');

		expect(chat).toMatch(/testid="memory-pins"/);
		expect(chat).toMatch(/memoryLinks\.pin\(/);
		expect(chat).toMatch(/memoryLinks\.olderPins\(/);
		expect(chat.indexOf('memory-pins')).toBeLessThan(chat.indexOf('memory-remembered'));

		for (const name of ['MemoryPin.svelte', 'MemoryPinEdit.svelte', 'MemoryOlderPins.svelte'])
			expect(source(name), name).not.toMatch(/accordion|collapsible|<details|aria-expanded/i);
	});

	it('writes only through the pins service (it sends the page token), and never past a button that is off', () => {
		const pin = source('MemoryPin.svelte');
		const edit = source('MemoryPinEdit.svelte');

		expect(pin).toMatch(/removePin\(/);
		expect(pin).toMatch(/undoPin\(/);
		expect(edit).toMatch(/editPin\(/);
		expect(edit).toMatch(/disabled=\{!changed/);
		expect(pin + edit).not.toMatch(/fetch\(/);
		expect(pin).toMatch(/goToMessage\(/);
	});

	it('draws a hand pin filled and an automatic one outlined, with words beside the shape', () => {
		expect(source('MemoryChat.svelte')).toMatch(/PinHandIcon/);
		expect(source('MemoryChat.svelte')).toMatch(/PinAutoIcon/);
		expect(source('PinHandIcon.svelte')).toMatch(/weight="fill"/);
		expect(source('PinAutoIcon.svelte')).toMatch(/weight="regular"/);
	});
});
