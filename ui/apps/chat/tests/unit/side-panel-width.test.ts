import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('side panel width', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('keeps the chat at least 520px wide next to the 280px sidebar', () => {
		vi.stubGlobal('window', { innerWidth: 1440 });
		expect(sidePanel.clamp(900)).toBe(640); // 1440 - 280 - 520
		expect(sidePanel.clamp(500)).toBe(500);
	});

	it('never goes below 320px, even in a small window', () => {
		vi.stubGlobal('window', { innerWidth: 1000 });
		expect(sidePanel.clamp(900)).toBe(320);
		expect(sidePanel.clamp(100)).toBe(320);
	});

	it('is at most 1200px in a huge window', () => {
		vi.stubGlobal('window', { innerWidth: 3000 });
		expect(sidePanel.clamp(2000)).toBe(1200);
	});

	it('opens closed', () => {
		expect(sidePanel.isOpen).toBe(false);
	});
});
