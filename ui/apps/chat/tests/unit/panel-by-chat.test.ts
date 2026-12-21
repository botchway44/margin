// The panel's per-chat records (docs/plans/per-chat-panel.md, docs/plans/panel-tabs.md 3): saved, read back, capped, the old shape converted once, and never trusting a damaged file.
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { bareTab, type ChatPanel, cleanPanel, isClean, MAX_CHATS, parsePanels, remember, serializePanels } from '#lib/stores/panel-by-chat.ts';
import { describe, expect, it } from 'vitest';

const view = (name: string) => ({ ...bareTab('view'), view: name });
const file = (path: string, page: number | null = null, scroll: number | null = null) => ({ kind: 'file' as const, page, path, scroll, view: null });
const open = (): ChatPanel => ({ active: 0, open: true, tabs: [bareTab('browser')] });
const parse = (...chats: (object | number | null)[]) => parsePanels(JSON.stringify({ chats }));

describe('the panel records', () => {
	it('round-trips what was saved, in the same order', () => {
		const map = new Map<string, ChatPanel>();

		map.set('a', { active: 1, open: true, tabs: [bareTab('browser'), file('/work/a.pdf', 4), view('tasks')] });
		map.set('b', { active: 0, open: false, tabs: [file('/work/b.txt', null, 120)] });

		expect([...parsePanels(serializePanels(map))]).toEqual([...map]);
	});

	it('never writes the new-chat page: it has no chat to belong to', () => {
		const map = new Map<string, ChatPanel>([[NEW_CHAT_DRAFT_KEY, open()], ['a', open()]]);

		expect([...parsePanels(serializePanels(map)).keys()]).toEqual(['a']);
	});

	it('drops a remembered file tab of an attached folder that names another chat, and keeps the active tab on the same tab', () => {
		const KEY = 'a1b2c3d4e5f60718';
		const mine = file(`@root/a/${KEY}/x.md`);
		const other = file(`@root/b/${KEY}/y.md`);
		const got = parse({ active: 2, key: 'a', open: true, tabs: [other, view('tasks'), mine] }).get('a');

		expect(got?.tabs.map((t) => (t.kind === 'file' ? t.path : t.view))).toEqual(['tasks', `@root/a/${KEY}/x.md`]);
		expect(got?.active).toBe(1);
		// the old one-file record is held to the same rule
		expect(parse({ file: `@root/b/${KEY}/y.md`, key: 'a', open: true, tab: 'files' }).get('a')?.tabs.some((t) => t.kind === 'file')).toBe(false);
	});

	it('drops the oldest past 200 chats and keeps the newest', () => {
		const map = new Map<string, ChatPanel>();

		for (let i = 0; i < MAX_CHATS + 5; i++) remember(map, `c${i}`, open());

		expect(map.size).toBe(MAX_CHATS);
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

	it('reads damaged text as nothing, and a damaged entry or tab as nothing', () => {
		expect(parsePanels('{not json').size).toBe(0);
		expect(parsePanels(null).size).toBe(0);
		expect(parsePanels('{"chats": 5}').size).toBe(0);

		const some = parse(5, null, { key: '' }, { active: 99, key: 'ok', open: 'yes', tabs: [5, null, { kind: 'nope' }, { kind: 'view', view: 'runs' }, { kind: 'file' }, { kind: 'file', page: -3, path: '/x', scroll: 'far' }] });

		// runs is never kept, a file with no path is nothing, a bad page or scroll is nothing; a bad active falls to the last tab
		expect([...some]).toEqual([['ok', { active: 0, open: false, tabs: [file('/x')] }]]);
	});

	it('keeps one tab per view however many were saved', () => {
		const some = parse({ key: 'a', open: true, tabs: [{ kind: 'view', view: 'logs' }, { kind: 'view', view: 'logs' }] });

		expect(some.get('a')?.tabs).toHaveLength(1);
	});

	it('calls a closed panel with no tabs clean', () => {
		expect(isClean(cleanPanel())).toBe(true);
		expect(isClean(open())).toBe(false);
		expect(isClean({ active: null, open: true, tabs: [] })).toBe(false);
	});
});

describe("the Files browser's folder", () => {
	const kept = (folder: unknown) => parse({ folder, key: 'a', open: true, tabs: [] }).get('a')?.folder;

	it('is kept with the chat, whatever tabs are open, and read back', () => {
		const map = new Map<string, ChatPanel>([['a', { active: null, folder: 'work/charts', open: false, tabs: [] }]]);

		expect(parsePanels(serializePanels(map)).get('a')?.folder).toBe('work/charts');
		expect(kept('')).toBe(''); // the top of the chat folder (Earlier files) is a folder too
		expect(isClean({ active: null, folder: 'work/x', open: false, tabs: [] })).toBe(false);
	});

	it('drops a path the store would refuse: dot pieces, a leading slash, a very long or deep one, the app\'s own names, not a string', () => {
		const deep = Array.from({ length: 33 }, () => 'a').join('/');

		for (const bad of ['work/../x', '..', '/etc', 'x'.repeat(2000), 'work/./x', 'work//x', 'work/.ssh', '.versions', 'work/.versions/x', 'Rules.MD', 'notebook/a', 'pins.jsonl', 'rules.md.tmp', deep, 'a/' + 'é'.repeat(130), 5, null, ['a']]) expect(kept(bad), JSON.stringify(bad)).toBeUndefined();

		expect(kept('work/ok')).toBe('work/ok');
		expect(kept(Array.from({ length: 32 }, () => 'a').join('/'))).toBeDefined();
	});

	it('is not part of a tab: a view tab keeps no path', () => {
		const logs = parse({ key: 'a', open: true, tabs: [{ kind: 'view', path: 'work/x', view: 'logs' }] }).get('a')?.tabs[0];

		expect(logs?.path).toBeNull();
	});
});

describe('the old record, converted once when read', () => {
	const old = (extra: object) => parse({ key: 'a', open: true, page: null, scroll: null, ...extra }).get('a');

	it('keeps a record that said nothing clean (closed, on the Files list, no file)', () => {
		const some = parse({ file: null, key: 'a', open: false, tab: 'files' });

		expect(isClean(some.get('a') ?? open())).toBe(true);
	});

	it('Browser becomes a browser tab, active', () => {
		expect(old({ file: null, tab: 'browser' })).toEqual({ active: 0, open: true, tabs: [bareTab('browser')] });
	});

	it('a file becomes a file tab with its page and scroll, active when it was the Files tab', () => {
		expect(old({ file: '/work/a.pdf', page: 6, tab: 'files' })).toEqual({ active: 0, open: true, tabs: [file('/work/a.pdf', 6)] });
		expect(old({ file: '/work/a.txt', scroll: 200, tab: 'files' })?.tabs).toEqual([file('/work/a.txt', null, 200)]);
	});

	it('Files, Tasks, Context and Logs become that view as a tab', () => {
		expect(old({ file: null, tab: 'files' })?.tabs).toEqual([view('files')]);
		expect(old({ file: null, tab: 'tasks' })?.tabs).toEqual([view('tasks')]);
		expect(old({ file: null, tab: 'context' })?.tabs).toEqual([view('context')]);
		expect(old({ file: null, tab: 'logs' })?.tabs).toEqual([view('logs')]);
	});

	it('a file left open under another tab keeps both, the tab that was on screen active', () => {
		const some = old({ file: '/work/a.pdf', tab: 'browser' });

		expect(some?.tabs).toEqual([file('/work/a.pdf'), bareTab('browser')]);
		expect(some?.active).toBe(1);
	});

	it('a page or scroll with no file is nothing; an unknown tab name starts clean', () => {
		expect(old({ file: null, page: 3, scroll: 9, tab: 'nope' })?.tabs).toEqual([]);
	});

	it('is written back in the new shape', () => {
		const some = old({ file: null, tab: 'logs' });
		const back = some ? parsePanels(serializePanels(new Map([['a', some]]))) : new Map<string, ChatPanel>();

		expect(JSON.parse(serializePanels(back)).chats[0].tabs).toEqual([view('logs')]);
	});
});

describe('a damaged or hostile file cannot make a strip it cannot draw', () => {
	const tabsOf = (tabs: (object | number | string | null)[], extra: object = {}) => parse({ key: 'a', open: true, tabs, ...extra }).get('a');

	it('keeps one tab per file path, per view and per board (the strip needs unique ids)', () => {
		const some = tabsOf([{ kind: 'file', path: '/a' }, { kind: 'file', page: 3, path: '/a' }, { kind: 'file', path: '/b' }, { kind: 'view', view: 'logs' }, { kind: 'view', view: 'logs' }, { kind: 'board' }, { kind: 'board' }]);

		expect(some?.tabs.map((t) => t.path ?? t.view ?? t.kind)).toEqual(['/a', '/b', 'logs', 'board']);
		expect(some?.tabs[0].page).toBeNull(); // the first one wins
	});

	it('reads at most 40 tabs', () => {
		const many = Array.from({ length: 5000 }, (_, n) => ({ kind: 'file', path: `/f${n}` }));

		expect(tabsOf(many)?.tabs).toHaveLength(40);
	});

	it('reads at most 12 browser places (the desktop app keeps 12 pages)', () => {
		const some = tabsOf(Array.from({ length: 30 }, () => ({ kind: 'browser' })));

		expect(some?.tabs).toHaveLength(12);
	});

	it('keeps the saved active tab pointing at the same tab after tabs were dropped, else the last one kept', () => {
		const dup = [{ kind: 'file', path: '/a' }, { kind: 'file', path: '/a' }, { kind: 'view', view: 'logs' }];

		expect(tabsOf(dup, { active: 2 })?.active).toBe(1);
		expect(tabsOf(dup, { active: 1 })?.active).toBe(1); // the dropped duplicate: the last tab kept
		expect(tabsOf(dup, { active: 99 })?.active).toBe(1);
	});

	it('reads corrupt lists as nothing', () => {
		expect(tabsOf([5, null, 'x', [], { kind: 7 }, { kind: 'file', path: 5 }])?.tabs).toEqual([]);
		expect(parse({ key: 'a', open: true, tabs: 'many' }).get('a')?.tabs).toEqual([]);
		expect(parse({ key: 'a', open: true, tabs: { length: 1e9 } }).get('a')?.tabs).toEqual([]);
	});
});

