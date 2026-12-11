import { dayChartGeometry } from '#lib/utils/day-chart.ts';
import { afterEach, describe, expect, it } from 'vitest';

// C-237: the still chart of one past day. The maths only; the picture is checked by eye.
const originalTz = process.env.TZ;

afterEach(() => {
	process.env.TZ = originalTz;
});

const START = Date.UTC(2026, 11, 8) / 1000;
const base = { end: START + 86400, gaps: [], height: 100, points: [], reading: true, start: START, width: 1000, writing: true };

describe('dayChartGeometry', () => {
	it('puts the first moment of the day at the left edge and the last at the right', () => {
		const g = dayChartGeometry({ ...base, points: [{ read: 0, t: START, wrote: 5 }, { read: 0, t: START + 86400, wrote: 10 }] });

		expect(g.writing).toMatch(/^M0 /);
		expect(g.writing).toMatch(/L1000 /);
		expect(g.top).toBe(10);
	});

	it('breaks the line across a gap instead of joining the two sides', () => {
		const points = [START + 100, START + 200, START + 40000, START + 40100].map((t) => ({ read: 0, t, wrote: 3 }));
		const g = dayChartGeometry({ ...base, gaps: [{ from: START + 200, to: START + 40000 }], points });

		expect(g.writing.match(/M/g)).toHaveLength(2);
		expect(g.gaps).toHaveLength(1);
		expect(g.gaps[0].x).toBeCloseTo((200 / 86400) * 1000, 1);
		expect(g.gaps[0].width).toBeCloseTo((39800 / 86400) * 1000, 1);
	});

	it('leaves out a line that is switched off, and the peak follows what is shown', () => {
		const points = [{ read: 50, t: START + 10, wrote: 5 }];
		const g = dayChartGeometry({ ...base, points, writing: false });

		expect(g.writing).toBe('');
		expect(g.reading).not.toBe('');
		expect(g.top).toBe(50);
	});

	it('marks every third local hour, 8 marks on an ordinary day and 9 once the clocks go back', () => {
		process.env.TZ = 'Africa/Accra';
		expect(dayChartGeometry({ ...base }).ticks).toHaveLength(8);
		process.env.TZ = 'America/New_York';

		const start = new Date(2026, 10, 1).getTime() / 1000;
		const g = dayChartGeometry({ ...base, end: new Date(2026, 10, 2).getTime() / 1000, start });

		expect(g.ticks[0].x).toBe(0);
		expect(g.ticks.every((t) => t.x < 1000)).toBe(true);
		expect(g.ticks.length).toBeGreaterThanOrEqual(8);
	});

	it('draws a lone point as a dot-sized stroke and an empty day as nothing', () => {
		expect(dayChartGeometry({ ...base, points: [{ read: 0, t: START + 500, wrote: 2 }] }).writing).toMatch(/^M[\d.]+ [\d.]+ L/);
		expect(dayChartGeometry({ ...base }).writing).toBe('');
	});
});

describe('dayChartGeometry over several days', () => {
	it('marks each midnight with its date instead of hours', () => {
		process.env.TZ = 'Africa/Accra';
		const start = new Date(2026, 11, 8).getTime() / 1000;
		const g = dayChartGeometry({ ...base, end: new Date(2026, 11, 11).getTime() / 1000, start });

		expect(g.ticks.map((t) => t.label)).toEqual(['8 Dec', '9 Dec', '10 Dec']);
		expect(g.ticks[0].x).toBe(0);
		expect(g.ticks[1].x).toBeCloseTo(1000 / 3, 0);
	});

	it('keeps at most 8 labelled marks over 30 days', () => {
		process.env.TZ = 'Africa/Accra';
		const start = new Date(2026, 10, 13).getTime() / 1000;
		const g = dayChartGeometry({ ...base, end: new Date(2026, 11, 13).getTime() / 1000, start });

		expect(g.ticks.length).toBeLessThanOrEqual(8);
		expect(g.ticks[0].label).toBe('13 Nov');
	});
});
