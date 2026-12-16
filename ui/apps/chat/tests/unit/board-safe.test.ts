import { FORBIDDEN_TYPES, isForbidden, withoutForbidden } from '#lib/components/app/board/board-safe.ts';
import { describe, expect, it } from 'vitest';

describe('what may never be on the board', () => {
	it('names the iframe (HTML in its data runs as a page) and the embeddable (an outside page)', () => {
		expect(FORBIDDEN_TYPES).toEqual(['embeddable', 'iframe']);
		expect(isForbidden({ type: 'iframe' })).toBe(true);
		expect(isForbidden({ type: 'embeddable' })).toBe(true);
		expect(isForbidden({ type: 'rectangle' })).toBe(false);
	});

	it('drops them and keeps the rest in order; with none it hands back the same list', () => {
		const list = [{ id: 'a', type: 'rectangle' }, { id: 'b', type: 'iframe' }, { id: 'c', type: 'arrow' }, { id: 'd', type: 'embeddable' }];

		expect(withoutForbidden(list).map((e) => e.id)).toEqual(['a', 'c']);

		const clean = [{ id: 'a', type: 'text' }];

		expect(withoutForbidden(clean)).toBe(clean);
	});
});
