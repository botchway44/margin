import { askNumbersMessage } from '#lib/utils/ask-numbers.ts';
import { parseWaits } from '#lib/utils/model-waits.ts';
import { describe, expect, it } from 'vitest';

const clock = () => '9:00 AM';
const slow = { ms: 1900000, paused: true, t: 5, tokens: 5000 };
const waits = parseWaits({
	count: 7,
	firstWord: {
		count: 6,
		fastest: 500,
		points: [
			{ ms: 500, paused: false, t: 1, tokens: 100, totalMs: 4500, written: 100 },
			{ ms: 1900000, paused: true, t: 5, tokens: 5000, totalMs: 1905000, written: 10 }
		],
		slowest: slow,
		slowest10: 6200,
		typical: 1500
	},
	reading: { fastest: 2500, typical: 500 },
	sizes: [],
	wait: { slowest: slow, slowest10: 6600, typical: 400 }
});

describe('askNumbersMessage', () => {
	it('holds the numbers on screen and the three things to explain', () => {
		const text = askNumbersMessage({
			clock,
			range: '8 Dec to 12 Dec',
			waits,
			writing: { average: 40.25, peak: 72.5 }
		});

		expect(text).toContain('8 Dec to 12 Dec');
		expect(text).toContain('72.5 tok/s');
		expect(text).toContain('40.3 tok/s');
		expect(text).toContain('1.5 s'); // typical first word
		expect(text).toContain('6.2 s'); // slowest 10%
		expect(text).toContain('0.5 s'); // fastest
		expect(text).toContain('31 min 40 s'); // slowest
		expect(text).toContain('500 tok/s typical'); // reading speed
		expect(text).toContain('7 requests');
		expect(text).toContain('6 chat sends');
		expect(text).toContain('Chat sends flagged paused or asleep: 1');
		expect(text).toContain('Slowest reading flagged paused or asleep: yes');
		expect(text).toMatch(/what is normal/);
		expect(text).toMatch(/what is slow/);
		expect(text).toMatch(/cannot be known/);
		expect(text).toMatch(/instead of guessing/);
		expect(text).toMatch(/not .*slow hardware/);
	});

	it('is built from numbers only: nothing but what it is handed appears', () => {
		const text = askNumbersMessage({ clock, range: 'the last 10 minutes', waits, writing: null });

		expect(text).not.toMatch(/MADE-UP/);
		expect(text).toContain('No writing recorded');
	});

	it('says the empty case in plain words', () => {
		const text = askNumbersMessage({
			clock,
			range: '8 Dec',
			waits: parseWaits({ count: 0, reading: null, sizes: [], wait: null }),
			writing: null
		});

		expect(text).toContain('No requests recorded yet');
		expect(text).not.toContain('NaN');
		expect(askNumbersMessage({ clock, range: '8 Dec', waits: null, writing: null })).toContain(
			'No requests recorded yet'
		);
	});
});
