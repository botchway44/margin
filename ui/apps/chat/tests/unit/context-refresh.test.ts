import { planRefresh } from '#lib/utils/context-refresh.ts';
import { describe, expect, it } from 'vitest';

describe('planRefresh', () => {
	it('counts when the rows belong to this chat and nothing is streaming', () => {
		expect(planRefresh({ busy: false, convId: 'a', shownFor: 'a' })).toEqual({ clear: false, run: true });
	});

	it('clears the rows when another chat opens, even while that chat is streaming (A\'s rows never show under B)', () => {
		expect(planRefresh({ busy: true, convId: 'b', shownFor: 'a' })).toEqual({ clear: true, run: false });
		expect(planRefresh({ busy: false, convId: 'b', shownFor: 'a' })).toEqual({ clear: true, run: true });
	});

	it('keeps the rows while the same chat streams (they are counted again after the reply)', () => {
		expect(planRefresh({ busy: true, convId: 'a', shownFor: 'a' })).toEqual({ clear: false, run: false });
	});

	it('clears and counts nothing when there is no chat (Home)', () => {
		expect(planRefresh({ busy: false, convId: null, shownFor: 'a' })).toEqual({ clear: true, run: false });
	});
});
