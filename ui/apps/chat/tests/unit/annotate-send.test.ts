import { ANNOTATE_MAX_MP, ANNOTATE_MAX_SIDE } from '#lib/constants/annotate.constants.ts';
import { fitSize } from '#lib/utils/annotate/flatten-size.ts';
import { mergeMessage, planSend } from '#lib/utils/annotate/send-plan.ts';
import { describe, expect, it } from 'vitest';

describe('where Send goes (plan 4.1)', () => {
	it('inside a chat it adds to THAT chat, never a new one', () => {
		expect(planSend('chat-1')).toEqual({ chatId: 'chat-1', target: 'chat' });
	});

	it('outside a chat it starts a new chat', () => {
		expect(planSend(undefined)).toEqual({ target: 'new' });
	});

	it('keeps what is already in the box and adds the notes under it', () => {
		expect(mergeMessage('my own words', 'Please look')).toBe('my own words\n\nPlease look');
		expect(mergeMessage('', 'Please look')).toBe('Please look');
		expect(mergeMessage('  \n', 'Please look')).toBe('Please look');
	});
});

describe('the size cap (plan 4.3)', () => {
	it('is 1.3 megapixels and 1568 px on the longest side', () => {
		expect(ANNOTATE_MAX_MP).toBe(1.3);
		expect(ANNOTATE_MAX_SIDE).toBe(1568);
	});

	it('leaves a small picture alone', () => {
		expect(fitSize(640, 400)).toEqual({ height: 400, scaled: false, width: 640 });
	});

	it('scales a big one under both limits and keeps the shape', () => {
		const out = fitSize(3000, 2000);

		expect(out.scaled).toBe(true);
		expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(ANNOTATE_MAX_SIDE);
		expect(out.width * out.height).toBeLessThanOrEqual(ANNOTATE_MAX_MP * 1_000_000);
		expect(out.width / out.height).toBeCloseTo(1.5, 1);
	});

	it('scales a very tall picture by its longest side', () => {
		const out = fitSize(800, 6000);

		expect(out.height).toBeLessThanOrEqual(ANNOTATE_MAX_SIDE);
		expect(out.width * out.height).toBeLessThanOrEqual(ANNOTATE_MAX_MP * 1_000_000);
	});
});
