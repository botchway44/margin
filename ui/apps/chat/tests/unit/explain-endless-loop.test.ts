import { findEndlessLoop } from '#lib/explain/endless-loop.ts';
import { describe, expect, it } from 'vitest';

describe('a loop that can never end is caught before the page runs', () => {
	it.each([
		'while (true) {}',
		'while(1){ x++; }',
		'for (;;) { draw(); }',
		'for(;;);',
		'while (true);',
		'if (a) { while (true) { work(); } }',
		'while (!0) { x++; }',
		'for (;;) { /* break */ }'
	])('catches %s', (code) => {
		expect(findEndlessLoop(`<script>${code}</script>`)).toMatch(/never ends/i);
	});

	it.each([
		'while (true) { x++; if (x > 9) break; }',
		'for (;;) { if (done()) return; }',
		'while (x < 10) { x++; }',
		'for (var i = 0; i < 9; i++) {}',
		'/* while (true) {} */ var a = 1;',
		'// for (;;) {}\nvar b = 2;',
		'function loop() { requestAnimationFrame(loop); }',
		'while (true) { try { step(); } catch (e) { throw e; } }'
	])('lets %s through', (code) => {
		expect(findEndlessLoop(`<script>${code}</script>`)).toBeNull();
	});
});

describe('it is a hint, not a protection', () => {
	it('is bypassed by plain rewrites (the watchdog that ends the frame is the protection)', () => {
		expect(findEndlessLoop('<script>while (2 > 1) { x++; }</script>')).toBeNull();
		expect(findEndlessLoop('<script>setTimeout(function () { var n = 0; while (n >= 0) { n = (n + 1) % 7; } }, 6000);</script>')).toBeNull();
	});
});
