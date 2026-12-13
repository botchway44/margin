import { MAX_HEIGHT, readFrameMessage } from '#lib/explain/messages.ts';
import { describe, expect, it } from 'vitest';

const frame = {};
const from = (data: unknown, source: unknown = frame) => readFrameMessage({ data, source }, frame);

describe('what the host accepts from the box', () => {
	it('accepts ready, error and height from the frame', () => {
		expect(from({ controls: 1, elements: 5, errors: ['x'], height: 200, kind: 'ready' })).toEqual({ controls: 1, elements: 5, errors: ['x'], height: 200, kind: 'ready' });
		expect(from({ kind: 'error', message: 'bad' })).toEqual({ kind: 'error', message: 'bad' });
		expect(from({ height: 120, kind: 'height' })).toEqual({ height: 120, kind: 'height' });
	});

	it('ignores a message from any other window', () => {
		expect(from({ height: 120, kind: 'height' }, {})).toBeNull();
		expect(from({ height: 120, kind: 'height' }, null)).toBeNull();
	});

	it('ignores other kinds and shapes', () => {
		for (const bad of [null, 'ready', 5, [], { code: 'alert(1)', kind: 'eval' }, { height: 'tall', kind: 'height' }, { kind: 'error' }, { elements: 'x', kind: 'ready' }]) {
			expect(from(bad)).toBeNull();
		}
	});

	it('clamps a huge or negative height and cuts a giant error', () => {
		expect(from({ height: 99999, kind: 'height' })).toEqual({ height: MAX_HEIGHT, kind: 'height' });
		expect(from({ height: -5, kind: 'height' })).toEqual({ height: 0, kind: 'height' });
		expect(from({ height: Number.NaN, kind: 'height' })).toBeNull();

		const e = from({ kind: 'error', message: 'x'.repeat(5000) });

		expect(e?.kind === 'error' && e.message.length).toBe(300);
	});

	it('never passes on anything but the known fields', () => {
		const m = from({ height: 10, html: '<img src=x>', kind: 'height', onclick: 'alert(1)' });

		expect(m).toEqual({ height: 10, kind: 'height' });
	});
});
