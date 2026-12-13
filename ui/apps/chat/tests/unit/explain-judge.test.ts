import { judge } from '#lib/explain/judge.ts';
import { describe, expect, it } from 'vitest';

const good = { controls: 1, elements: 8, errors: [] as string[], height: 300 };

describe('the test before a page is shown', () => {
	it('passes a page that drew something and had no error', () => {
		expect(judge(good, true)).toEqual({ ok: true });
	});

	it('fails on any error and says what it was', () => {
		const v = judge({ ...good, errors: ['boom is not defined'] }, false);

		expect(v.ok).toBe(false);

		if (!v.ok) expect(v.error).toContain('boom is not defined');
	});

	it('fails an empty page', () => {
		const v = judge({ ...good, elements: 0, height: 0 }, false);

		expect(v.ok).toBe(false);

		if (!v.ok) expect(v.error).toMatch(/nothing|empty|drew/i);
	});

	it('fails a page with fewer than three visible things', () => {
		expect(judge({ ...good, elements: 2 }, false).ok).toBe(false);
		expect(judge({ ...good, elements: 3 }, false).ok).toBe(true);
	});

	it('fails when a control was expected and none is in the page', () => {
		expect(judge({ ...good, controls: 0 }, true).ok).toBe(false);
		expect(judge({ ...good, controls: 0 }, false).ok).toBe(true);
	});

	it('fails a page that is zero tall', () => {
		expect(judge({ ...good, height: 0 }, false).ok).toBe(false);
	});

	it('keeps the error text short and to five lines', () => {
		const v = judge({ ...good, errors: Array.from({ length: 9 }, (_, i) => `e${i} ${'x'.repeat(900)}`) }, false);

		expect(v.ok).toBe(false);

		if (!v.ok) {
			expect(v.error.split('\n').length).toBeLessThanOrEqual(6);
			expect(v.error.length).toBeLessThan(2000);
		}
	});
});
