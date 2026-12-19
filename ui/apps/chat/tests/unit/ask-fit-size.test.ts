import { MARK_MAX_MP, MARK_MAX_SIDE } from '#lib/constants/ask-marks.constants.ts';
import { fitSize } from '#lib/utils/picture/flatten-size.ts';
import { describe, expect, it } from 'vitest';

describe('the size cap of a marked picture', () => {
	it('is 1.3 megapixels and 1568 px on the longest side', () => {
		expect(MARK_MAX_MP).toBe(1.3);
		expect(MARK_MAX_SIDE).toBe(1568);
	});

	it('leaves a small picture alone', () => {
		expect(fitSize(640, 400)).toEqual({ height: 400, scaled: false, width: 640 });
	});

	it('scales a big one under both limits and keeps the shape', () => {
		const out = fitSize(3000, 2000);

		expect(out.scaled).toBe(true);
		expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(MARK_MAX_SIDE);
		expect(out.width * out.height).toBeLessThanOrEqual(MARK_MAX_MP * 1_000_000);
		expect(out.width / out.height).toBeCloseTo(1.5, 1);
	});

	it('scales a very tall picture by its longest side', () => {
		const out = fitSize(800, 6000);

		expect(out.height).toBeLessThanOrEqual(MARK_MAX_SIDE);
		expect(out.width * out.height).toBeLessThanOrEqual(MARK_MAX_MP * 1_000_000);
	});
});
