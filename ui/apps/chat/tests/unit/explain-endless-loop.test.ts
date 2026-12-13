import { findEndlessLoop } from '#lib/explain/endless-loop.ts';
import { describe, expect, it } from 'vitest';

describe('a loop that can never end is caught before the page runs', () => {
	it.each([
		'while (true) {}',
		'while(1){ x++; }',
		'for (;;) { draw(); }',
		'for(;;);',
		'while (true);',
		'if (a) { while (true) { work(); } }'
	])('catches %s', (code) => {
		expect(findEndlessLoop(`<script>${code}</script>`)).toMatch(/never ends/i);
	});

	it.each([
		'while (true) { x++; if (x > 9) break; }',
		'for (;;) { if (done()) return; }',
		'while (x < 10) { x++; }',
		'for (var i = 0; i < 9; i++) {}',
		'function loop() { requestAnimationFrame(loop); }',
		'while (true) { try { step(); } catch (e) { throw e; } }'
	])('lets %s through', (code) => {
		expect(findEndlessLoop(`<script>${code}</script>`)).toBeNull();
	});
});
