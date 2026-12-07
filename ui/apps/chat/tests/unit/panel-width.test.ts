import { describe, expect, it } from 'vitest';
import { clampPanelWidth, panelWidthAfterKey } from '#lib/utils/panel-width.ts';
import { LIST_ROW_CLASS, LIST_ROW_GUTTER_CLASS } from '#lib/constants/css-classes.constants.ts';

describe('the width of a resizable side panel', () => {
	it('stays between the minimum and the maximum', () => {
		expect(clampPanelWidth(100, 280, 640)).toBe(280);
		expect(clampPanelWidth(900, 280, 640)).toBe(640);
		expect(clampPanelWidth(400.4, 280, 640)).toBe(400);
	});

	it('never drops below the minimum when the window leaves less room than that', () => {
		expect(clampPanelWidth(500, 280, 200)).toBe(280);
	});

	it('moves 24px per arrow key: left widens, right narrows, other keys do nothing', () => {
		expect(panelWidthAfterKey('ArrowLeft', 300)).toBe(324);
		expect(panelWidthAfterKey('ArrowRight', 300)).toBe(276);
		expect(panelWidthAfterKey('Enter', 300)).toBeNull();
	});
});

describe('the shared list row', () => {
	it('has inner padding of at least 8px each side, 44px height, rounded, and a gutter that cancels it', () => {
		expect(LIST_ROW_CLASS).toMatch(/\bpx-3\b/);
		expect(LIST_ROW_CLASS).toMatch(/\bmin-h-11\b/);
		expect(LIST_ROW_CLASS).toMatch(/\brounded-lg\b/);
		expect(LIST_ROW_GUTTER_CLASS).toBe('-mx-3');
	});
});
