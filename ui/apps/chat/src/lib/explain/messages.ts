// What the host accepts from the box. One way only: the page reports, the host never answers and never runs,
// renders or follows anything it receives. Anything else is dropped.

export const MAX_HEIGHT = 640;
const MAX_TEXT = 300;
const MAX_COUNT = 100_000;

export type FrameMessage =
	| { controls: number; elements: number; errors: string[]; height: number; kind: 'ready' }
	| { height: number; kind: 'height' }
	| { kind: 'error'; message: string };

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown, max: number): number | null {
	if (typeof v !== 'number' || !Number.isFinite(v)) return null;

	return Math.max(0, Math.min(max, Math.round(v)));
}

/** The message if it came from `frame` and has a known shape, with numbers clamped and text cut; otherwise null. */
export function readFrameMessage(event: { data: unknown; source: unknown }, frame: unknown): FrameMessage | null {
	if (frame == null || event.source !== frame || !isRecord(event.data)) return null;

	const d = event.data;

	if (d.kind === 'height') {
		const height = num(d.height, MAX_HEIGHT);

		return height === null ? null : { height, kind: 'height' };
	}

	if (d.kind === 'error') {
		return typeof d.message === 'string' ? { kind: 'error', message: d.message.slice(0, MAX_TEXT) } : null;
	}

	if (d.kind === 'ready') {
		const controls = num(d.controls, MAX_COUNT);
		const elements = num(d.elements, MAX_COUNT);
		const height = num(d.height, MAX_HEIGHT);

		if (controls === null || elements === null || height === null || !Array.isArray(d.errors)) return null;

		const errors = d.errors.filter((e): e is string => typeof e === 'string').slice(0, 10).map((e) => e.slice(0, MAX_TEXT));

		return { controls, elements, errors, height, kind: 'ready' };
	}

	return null;
}
