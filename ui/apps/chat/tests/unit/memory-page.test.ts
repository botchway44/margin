import { ROUTES } from '#lib/constants/routes.constants.ts';
import { findShortcut } from '#lib/constants/shortcut-registry.ts';
import { SIDEBAR_ACTIONS_ITEMS } from '#lib/constants/ui.constants.ts';
import { SidebarAction } from '#lib/enums/ui.enums.ts';
import {
	chatLine,
	chatTitle,
	localPage,
	MEMORY_PAGE_SIZE,
	partLine,
	whenText
} from '#lib/utils/memory-page.ts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The Memory page (memory v2 slice 5): its words, its paging, its place in the app, and the rules a screen must keep (AGENTS.md section 4, rule 22). */
const ROOT = join(import.meta.dirname, '../..');
const MEMORY = join(ROOT, 'src/lib/components/app/memory');

describe('the line under a row', () => {
	it('says how many notes and stored parts a chat holds, and says so when it holds none', () => {
		expect(chatLine({ notes: 4, parts: 11 })).toBe('4 notes, 11 stored parts');
		expect(chatLine({ notes: 1, parts: 0 })).toBe('1 note');
		expect(chatLine({ notes: 0, parts: 1 })).toBe('1 stored part');
		expect(chatLine({ notes: 0, parts: 0 })).toBe('Nothing stored yet');
	});

	it('says what a stored part holds, never an id, and a group says how many parts it folds', () => {
		expect(partLine({ actions: 21, decisions: 3, from: 0, kind: 'leaf', parts: 0 })).toBe(
			'3 decisions, 21 actions'
		);
		expect(partLine({ actions: 1, decisions: 1, from: 0, kind: 'leaf', parts: 0 })).toBe(
			'1 decision, 1 action'
		);
		expect(partLine({ actions: 0, decisions: 0, from: 0, kind: 'leaf', parts: 0 })).toBe(
			'Nothing recorded'
		);
		expect(partLine({ actions: 5, decisions: 2, from: 0, kind: 'group', parts: 8 })).toBe(
			'8 earlier parts'
		);
		expect(
			partLine({ actions: 0, decisions: 1, from: 1765290000000, kind: 'leaf', parts: 0 })
		).toMatch(/ · 1 decision$/);
	});

	it('leaves the time out when the messages carried none', () => {
		expect(whenText(0)).toBe('');
		expect(whenText(1765290000000)).not.toBe('');
	});

	it('names a chat that was deleted in plain words', () => {
		expect(chatTitle(null)).toBe('A chat that was deleted');
		expect(chatTitle('Orders system')).toBe('Orders system');
	});
});

describe('paging a list that is already in memory', () => {
	const rows = Array.from({ length: MEMORY_PAGE_SIZE * 2 + 7 }, (_, n) => n);

	it('gives 50 rows a page and a cursor until the end', () => {
		const first = localPage(rows, null);

		expect(first.items).toHaveLength(MEMORY_PAGE_SIZE);
		expect(first.hasMore).toBe(true);

		const second = localPage(rows, first.nextCursor);
		const third = localPage(rows, second.nextCursor);

		expect(third.items).toHaveLength(7);
		expect(third.hasMore).toBe(false);
		expect(third.nextCursor).toBeNull();
		expect([...first.items, ...second.items, ...third.items]).toEqual(rows);
	});

	it('a list of exactly one page has no second page', () => {
		expect(localPage(rows.slice(0, MEMORY_PAGE_SIZE), null).hasMore).toBe(false);
		expect(localPage([], null)).toEqual({ hasMore: false, items: [], nextCursor: null });
	});
});

describe('where Memory is in the app', () => {
	it('is a sidebar destination with its own shortcut', () => {
		const item = SIDEBAR_ACTIONS_ITEMS.find((entry) => entry.action === SidebarAction.MEMORY);

		expect(item?.tooltip).toBe('Memory');
		expect(findShortcut('go-memory').destination).toBe(SidebarAction.MEMORY);
		expect(findShortcut('go-memory').keys).toEqual(['cmd', '7']);
	});

	it('has every route the page links to, each a real file', () => {
		for (const route of [
			ROUTES.MEMORY,
			ROUTES.MEMORY_ABOUT,
			ROUTES.MEMORY_CHAT,
			ROUTES.MEMORY_FILE,
			ROUTES.MEMORY_FILES,
			ROUTES.MEMORY_NODE,
			ROUTES.MEMORY_NOTE,
			ROUTES.MEMORY_OLDER_PINS,
			ROUTES.MEMORY_PIN,
			ROUTES.MEMORY_PIN_EDIT,
			ROUTES.MEMORY_VERSION,
			ROUTES.MEMORY_WORDS
		]) {
			expect(statSync(join(ROOT, 'src/routes', route, '+page.svelte')).isFile(), route).toBe(true);
			expect(statSync(join(ROOT, 'src/routes', route, '+page.ts')).isFile(), route).toBe(true);
		}
	});
});

describe('the screens keep the design rules', () => {
	const files = readdirSync(MEMORY).filter((name) => name.endsWith('.svelte'));
	const source = (name: string) => readFileSync(join(MEMORY, name), 'utf8');

	it('has no accordion, collapsible or in-row form: a row opens its own page', () => {
		for (const name of files)
			expect(source(name), name).not.toMatch(/accordion|collapsible|<details|aria-expanded/i);
	});

	it('shows every list through the shared row and pages a long one', () => {
		for (const name of [
			'MemoryList.svelte',
			'MemoryChat.svelte',
			'MemoryFiles.svelte',
			'MemoryFile.svelte'
		])
			expect(source(name), name).toMatch(/HomeRow/);
		for (const name of [
			'MemoryList.svelte',
			'MemoryChat.svelte',
			'MemoryWords.svelte',
			'MemoryFiles.svelte',
			'MemoryFile.svelte'
		])
			expect(source(name), name).toMatch(/InfiniteSentinel/);
	});

	it('waits on the store through the shared load gate (a skeleton, never "Loading...", and an error with Retry)', () => {
		for (const name of files.filter(
			(n) =>
				![
					'LearnedPage.svelte', // only the frame: the shared LearnedChanges inside it waits on the store with the gate
					'MemoryFrame.svelte',
					'MemorySection.svelte',
					'PinAutoIcon.svelte',
					'PinHandIcon.svelte'
				].includes(n)
		)) {
			expect(source(name), name).not.toMatch(/Loading\.\.\./);
			expect(source(name), name).toMatch(/LoadError/);
		}
	});

	it('builds every address from the route ids, never a hand-written path', () => {
		for (const name of files) expect(source(name), name).not.toMatch(/['"`]#?\/memory/);
	});

	it('does not hard-code where a chat keeps its files: the store names every path (workspaces move them)', () => {
		const all = [
			...files.map(source),
			readFileSync(join(ROOT, 'src/lib/services/memory-page.service.ts'), 'utf8'),
			readFileSync(join(ROOT, 'src/lib/utils/memory-page.ts'), 'utf8')
		].join('\n');

		expect(all).not.toMatch(/chats\/|episodes\/|me\/rules|node-\d|\.margin/);
	});

	it('keeps the person own words when the note changed under them: they go beside the new text, never away', () => {
		const text = source('MemoryText.svelte');

		expect(text).not.toMatch(/draft = ''/);
		expect(text).toMatch(/mine = draft/);
		expect(text).toMatch(/data-testid="memory-use-mine"/);
		expect(text).toMatch(/data-testid="memory-discard-mine"/);
		// the words they have not saved also stop a Back that would lose them
		expect(text).toMatch(/mine !== ''/);
	});

	it('says too long in words, not only in colour, and shows the store reason for a note it cannot edit', () => {
		const text = source('MemoryText.svelte');

		expect(text).toMatch(/' · too long'/);
		expect(text).toMatch(/note\.data\?\.reason/);
		expect(text).not.toMatch(/written by Margin/);
	});

	it('sends the page token with a save, like every other write', () => {
		const service = readFileSync(join(ROOT, 'src/lib/services/memory-page.service.ts'), 'utf8');

		expect(service).toMatch(/UI_TOKEN_HEADER\]: await uiToken\.get\(\)/);
	});

	it('shows no button that does nothing: the writes are the two editors Save (each needs a changed text) and the pin page Remove, Undo and Put back', () => {
		expect(source('MemoryText.svelte')).toMatch(/disabled=\{!changed/);
		expect(source('MemoryPinEdit.svelte')).toMatch(/disabled=\{!changed/);
		// the ladder (pins P8, W5) is built: ONLY the pin page offers Keep for this project / Keep for all chats, each wired to the store's keep route
		const others = files.filter((f) => !f.endsWith('MemoryPin.svelte'));

		expect(others.map(source).join('\n')).not.toMatch(
			/Keep for all chats|Keep for this project|>Delete</
		);
		expect(source('MemoryPin.svelte')).toMatch(/keepPin\(id, pid, place\)/);
		expect(source('MemoryPin.svelte')).not.toMatch(/>Delete</);
	});
});
