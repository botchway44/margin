import { parseWaits, waitWords } from '#lib/utils/model-waits.ts';
import { describe, expect, it } from 'vitest';

describe('waitWords', () => {
	it('says a wait in plain seconds, or minutes once it is long', () => {
		expect(waitWords(80)).toBe('0.1 s');
		expect(waitWords(182.31)).toBe('0.2 s');
		expect(waitWords(2500)).toBe('2.5 s');
		expect(waitWords(30000)).toBe('30 s');
		expect(waitWords(65000)).toBe('1 min 5 s');
		expect(waitWords(120000)).toBe('2 min');
	});
});

describe('parseWaits', () => {
	it('reads the store answer and refuses anything else', () => {
		expect(parseWaits(null)).toBeNull();
		expect(parseWaits({ error: 'x' })).toBeNull();
		expect(parseWaits({ count: 0, reading: null, wait: null, sizes: [], window: 60 })).toEqual({ count: 0, reading: null, sizes: [], wait: null });

		const got = parseWaits({
			count: 3,
			reading: { fastest: 2500, typical: 500 },
			sizes: [{ count: 3, id: 'under-200', label: 'Under 200 tokens', slowest: { ms: 4000, t: 10, paused: false, tokens: 150 }, slowest10: 3000, typical: 200 }, { count: 0, id: '200-2k', label: '200 to 2,000' }],
			wait: { slowest: { ms: 4000, t: 10, paused: false, tokens: 150 }, slowest10: 3000, typical: 200 }
		});

		expect(got?.wait?.slowest.t).toBe(10);
		expect(got?.wait?.slowest.paused).toBe(false);
		expect(got?.sizes[1]).toEqual({ count: 0, id: '200-2k', label: '200 to 2,000', wait: null });
		expect(got?.sizes[0].wait?.typical).toBe(200);
	});

	it('keeps the flag on a paused wait', () => {
		const got = parseWaits({ count: 1, reading: null, sizes: [], wait: { slowest: { ms: 1900000, paused: true, t: 5, tokens: 5000 }, slowest10: 1, typical: 1 } });

		expect(got?.wait?.slowest).toEqual({ ms: 1900000, paused: true, t: 5, tokens: 5000 });
	});
});
