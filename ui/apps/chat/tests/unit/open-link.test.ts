import { describe, expect, it } from 'vitest';
import { linkTarget } from '#lib/utils/open-link.ts';

describe('where a margin:// link (a notification click) goes', () => {
	it('opens an item named by its job and run, or by its task', () => {
		expect(linkTarget({ job: 'task', run: '-', task: 't-1', update: 'u-aabbccdd' })).toEqual({ job: 'task', kind: 'update', run: '', task: 't-1', update: 'u-aabbccdd' });
		expect(linkTarget({ job: 'j-1', run: '170', task: '-', update: 'u-aabbccdd' })).toEqual({ job: 'j-1', kind: 'update', run: '170', task: '', update: 'u-aabbccdd' });
	});

	it('a link with nothing in it goes Home', () => {
		expect(linkTarget({ job: '-', run: '-', task: '-', update: '-' })).toEqual({ kind: 'home' });
		expect(linkTarget({})).toEqual({ kind: 'home' });
	});

	it('ignores text that is not a plain id', () => {
		expect(linkTarget({ job: '../../x', run: '-', task: '-', update: '-' })).toEqual({ kind: 'home' });
	});
});
