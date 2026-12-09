import { describe, expect, it } from 'vitest';
import { MAX_KEPT_LINES, appendLines, applyRefresh, prependLines, tabsFor, tailUrl } from '#lib/utils/log-sources.ts';

describe('log sources', () => {
	it('puts All first, then one tab per source, marking the ones with nothing written', () => {
		const tabs = tabsFor([
			{ id: 'scheduler', label: 'Scheduler', timed: true, size: 10, modified: 1 },
			{ id: 'sandbox', label: 'Sandbox', timed: true, size: 0, modified: null }
		]);

		expect(tabs.map((t) => t.id)).toEqual(['all', 'scheduler', 'sandbox']);
		expect(tabs.map((t) => t.empty)).toEqual([false, false, true]);
	});

	it('builds a tail address with only the cursors that are set', () => {
		expect(tailUrl('http://s', { file: 'scheduler' })).toBe('http://s/api/logs/tail?file=scheduler&lines=400');
		expect(tailUrl('http://s', { file: 'store', lines: 50, before: 900, after: null })).toBe('http://s/api/logs/tail?file=store&lines=50&before=900');
		expect(tailUrl('http://s', { file: 'store', after: 0 })).toContain('after=0');
	});

	it('keeps a followed log under the cap by dropping its oldest lines', () => {
		const have = Array.from({ length: MAX_KEPT_LINES }, (_, i) => `l${i}`);
		const next = appendLines(have, ['new1', 'new2']);

		expect(next.length).toBe(MAX_KEPT_LINES);
		expect(next[0]).toBe('l2');
		expect(next.at(-1)).toBe('new2');
		expect(appendLines(have, [])).toBe(have);
	});

	it('puts an earlier page above what is shown', () => {
		expect(prependLines(['a', 'b'], ['c'])).toEqual(['a', 'b', 'c']);
	});

	it('appends a refresh, but starts over when the file was rotated or is another file', () => {
		expect(applyRefresh(['a'], { lines: ['b'], before: null, end: 4, name: 'x.log' }, 'x.log')).toEqual({ lines: ['a', 'b'], replaced: false });
		expect(applyRefresh(['a'], { lines: ['z'], before: null, end: 2, reset: true, name: 'x.log' }, 'x.log')).toEqual({ lines: ['z'], replaced: true });
		expect(applyRefresh(['a'], { lines: ['n'], before: null, end: 2, name: 'app-2026-12-10.jsonl' }, 'app-2026-12-09.jsonl')).toEqual({ lines: ['n'], replaced: true });
	});

});
