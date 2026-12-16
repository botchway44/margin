// The panel's tab strip as plain data (docs/plans/panel-tabs.md): opening, selecting, closing, matching browser pages to the desktop app's tabs (also after a restart), and what is kept per chat.
import { bareTab } from '#lib/stores/panel-by-chat.ts';
import { BOARD_READY, boardItem, browserItem, closeItem, docItem, emptyState, fileItem, fromRecord, openItem, type PanelState, selectItem, syncBrowser, toRecord, updateFile, viewItem } from '#lib/stores/panel-tabs.ts';
import { describe, expect, it } from 'vitest';

const ids = (s: PanelState) => s.items.map((i) => i.id);
const build = (...items: Parameters<typeof openItem>[1][]): PanelState => items.reduce(openItem, emptyState());

describe('opening, selecting and closing', () => {
	it('opens at the end and selects it', () => {
		const s = build(viewItem('files'), browserItem(3));

		expect(ids(s)).toEqual(['view:files', 'b3']);
		expect(s.active).toBe('b3');
	});

	it('a view, a file and the attachment are one tab each: opening again selects it', () => {
		const s = openItem(build(viewItem('tasks'), fileItem('/a'), docItem()), viewItem('tasks'));

		expect(s.items).toHaveLength(3);
		expect(s.active).toBe('view:tasks');
		expect(openItem(s, fileItem('/a', 5)).items.filter((i) => i.kind === 'file')).toHaveLength(1);
		expect(openItem(s, docItem()).items).toHaveLength(3);
	});

	it('selecting a tab that is not there changes nothing', () => {
		const s = build(viewItem('files'));

		expect(selectItem(s, 'nope')).toBe(s);
	});

	it('closing the active tab lands on the one that took its place, else the one before; the last leaves the empty state', () => {
		const s = build(viewItem('files'), viewItem('tasks'), viewItem('logs'));

		expect(closeItem(selectItem(s, 'view:tasks'), 'view:tasks').active).toBe('view:logs');
		expect(closeItem(s, 'view:logs').active).toBe('view:tasks');
		expect(closeItem(selectItem(s, 'view:files'), 'view:tasks').active).toBe('view:files');
		expect(closeItem(closeItem(closeItem(s, 'view:logs'), 'view:tasks'), 'view:files')).toEqual(emptyState());
		expect(closeItem(s, 'view:none')).toBe(s);
	});

	it('keeps a file tab its own page and scroll', () => {
		const s = updateFile(build(fileItem('/a'), fileItem('/b')), 'file:/a', { page: 4, scroll: 80 });

		expect(s.items.map((i) => (i.kind === 'file' ? [i.page, i.scroll] : null))).toEqual([[4, 80], [null, null]]);
	});

	it('the board is one tab: opening it again selects it, and it closes like any tab', () => {
		expect(BOARD_READY).toBe(true);

		const once = openItem(emptyState(), boardItem());
		const twice = openItem(openItem(once, viewItem('files')), boardItem());

		expect(once).toEqual({ active: 'board', items: [{ id: 'board', kind: 'board' }] });
		expect(twice.items.filter((i) => i.kind === 'board')).toHaveLength(1);
		expect(twice.active).toBe('board');
		expect(closeItem(once, 'board')).toEqual(emptyState());
	});
});

describe('matching the browser pages to the desktop app', () => {
	it('a new page goes at the end; a page that is gone leaves; the strip follows the desktop app while a browser tab is on screen', () => {
		let s = syncBrowser(build(viewItem('files'), browserItem(1)), [1, 2], 2);

		expect(ids(s)).toEqual(['view:files', 'b1', 'b2']);
		expect(s.active).toBe('b2');

		s = syncBrowser(s, [2], 2);

		expect(ids(s)).toEqual(['view:files', 'b2']);
	});

	it('does not pull the person off a file or a view when the agent opens a page', () => {
		const s = syncBrowser(build(browserItem(1), fileItem('/a')), [1, 2], 2);

		expect(s.active).toBe('file:/a');
		expect(ids(s)).toEqual(['b1', 'file:/a', 'b2']);
	});

	it('when the active page closes, the tab beside it is shown', () => {
		const s = syncBrowser(build(viewItem('files'), browserItem(1), browserItem(2)), [1], null);

		expect(s.active).toBe('b1');
	});

	it('after a restart the k-th place is matched to the k-th desktop tab, extras go at the end, places left over are dropped', () => {
		const restored = fromRecord({ active: 2, open: true, tabs: [bareTab('browser'), { ...bareTab('view'), view: 'logs' }, bareTab('browser'), bareTab('browser')] });

		expect(ids(restored)).toEqual(['pending-0', 'view:logs', 'pending-2', 'pending-3']);

		const two = syncBrowser(restored, [11, 12], 12);

		expect(ids(two)).toEqual(['b11', 'view:logs', 'b12']);
		expect(two.active).toBe('b12');

		const three = syncBrowser(restored, [11, 12, 13, 14, 15], 11);

		expect(ids(three)).toEqual(['b11', 'view:logs', 'b12', 'b13', 'b14', 'b15']);
	});

	it('a place that is on screen keeps being on screen when it is matched', () => {
		const restored = fromRecord({ active: 1, open: true, tabs: [{ ...bareTab('view'), view: 'logs' }, bareTab('browser')] });

		expect(syncBrowser(restored, [7], null).active).toBe('b7');
	});

	it('an empty chat the agent opens a page in shows the page', () => {
		expect(syncBrowser(emptyState(), [4], 4).active).toBe('b4');
	});
});

describe('what is kept per chat', () => {
	it('keeps the order and the active tab, a browser page as a bare place', () => {
		const record = toRecord(build(viewItem('files'), browserItem(5), fileItem('/a.pdf', 3, null)), true);

		expect(record.tabs.map((t) => t.kind)).toEqual(['view', 'browser', 'file']);
		expect(record.active).toBe(2);
		expect(JSON.stringify(record)).not.toContain('5');
		expect(fromRecord(record).active).toBe('file:/a.pdf');
	});

	it('leaves out the attachment and the Runs tab, and the active tab is the nearest kept one before it', () => {
		const record = toRecord(build(viewItem('files'), docItem(), viewItem('runs')), false);

		expect(record.tabs).toHaveLength(1);
		expect(record.active).toBe(0);
	});

	it('an empty strip is the empty state', () => {
		expect(toRecord(emptyState(), true)).toEqual({ active: null, open: true, tabs: [] });
		expect(fromRecord({ active: null, open: true, tabs: [] })).toEqual(emptyState());
	});

	it('a saved board comes back as the board tab, and the board is kept in the record', () => {
		const state = fromRecord({ active: 0, open: true, tabs: [bareTab('board')] });

		expect(state).toEqual({ active: 'board', items: [{ id: 'board', kind: 'board' }] });
		expect(toRecord(state, true).tabs.map((t) => t.kind)).toEqual(['board']);
	});
});
