import { shortDay } from './activity-range.ts';

/** The maths of the still chart of one past day (DayChart.svelte): where each point, gap and hour mark sits in a width x height picture. */
interface Point {
	t: number;
	wrote: number;
	read: number;
}

interface Gap {
	from: number;
	to: number;
}

interface Input {
	points: Point[];
	gaps: Gap[];
	start: number;
	end: number;
	width: number;
	height: number;
	writing: boolean;
	reading: boolean;
}

export interface DayChartGeometry {
	/** SVG path data for each line; empty when it is switched off or has no points */
	writing: string;
	reading: string;
	gaps: { x: number; width: number }[];
	ticks: { x: number; label: string }[];
	/** the largest value shown, for the readout */
	top: number;
}

const PAD = 4;
const TICK_HOURS = 3;
/** longer than a day (25 hours, for the clock change) the marks are dates, not hours */
const LONG_SPAN = 25 * 3600;
const MAX_MARKS = 8;

export function dayChartGeometry(input: Input): DayChartGeometry {
	const { end, gaps, height, points, reading, start, width, writing } = input;
	const span = Math.max(1, end - start);
	const top = Math.max(0, ...points.map((p) => Math.max(writing ? p.wrote : 0, reading ? p.read : 0)));
	const scale = Math.max(top, 1);
	const x = (t: number) => Math.min(width, Math.max(0, ((t - start) / span) * width));
	const y = (v: number) => height - PAD - (v / scale) * (height - 2 * PAD);
	const round = (n: number) => Math.round(n * 10) / 10;
	const broken = (a: Point, b: Point) => gaps.some((g) => g.from >= a.t - 1 && g.to <= b.t + 1);

	function line(pick: (p: Point) => number): string {
		let path = '';

		points.forEach((p, i) => {
			const here = `${round(x(p.t))} ${round(y(pick(p)))}`;
			const before = points[i - 1];
			const after = points[i + 1];

			if (!before || broken(before, p)) path += `M${here} `;
			else path += `L${here} `;

			// a point alone between two gaps would draw nothing
			if ((!before || broken(before, p)) && (!after || broken(p, after))) path += `L${round(x(p.t) + 0.5)} ${round(y(pick(p)))} `;
		});

		return path.trim();
	}

	const ticks: { x: number; label: string }[] = [];
	const first = new Date(start * 1000);

	if (end - start > LONG_SPAN) {
		// several days: one mark per midnight, thinned to at most MAX_MARKS so the dates never touch
		const days = Math.ceil((end - start) / 86400);
		const every = Math.ceil(days / MAX_MARKS);

		for (let i = 0; i < days; i += every) {
			const at = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);

			if (at.getTime() / 1000 >= end) break;

			ticks.push({ label: shortDay(at), x: round(x(at.getTime() / 1000)) });
		}
	}

	for (let hour = 0; end - start <= LONG_SPAN && hour < 25; hour += TICK_HOURS) {
		const at = new Date(first.getFullYear(), first.getMonth(), first.getDate(), hour);

		if (at.getTime() / 1000 >= end) break;

		ticks.push({ label: at.toLocaleTimeString([], { hour: 'numeric' }), x: round(x(at.getTime() / 1000)) });
	}

	return {
		gaps: gaps.map((g) => ({ width: round(x(g.to) - x(g.from)), x: round(x(g.from)) })).filter((g) => g.width >= 1),
		reading: reading ? line((p) => p.read) : '',
		ticks,
		top,
		writing: writing ? line((p) => p.wrote) : ''
	};
}
