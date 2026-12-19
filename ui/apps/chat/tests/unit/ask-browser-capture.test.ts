import { OLDER_APP_TEXT, readCapture } from '#lib/utils/ask/browser-surface.ts';
import { describe, expect, it } from 'vitest';

describe('the picture the page gave back', () => {
	const ok = { cssHeight: 600, cssWidth: 800, height: 1200, mode: 'viewport', ok: true, png: 'iVBORw0KGgo=', selection: 'a b', title: 'T', url: 'https://example.test/', width: 1600 };

	it('reads a good capture', () => {
		const out = readCapture(ok);

		expect(out.kind).toBe('picture');

		if (out.kind !== 'picture') return;

		expect(out.width).toBe(1600);
		expect(out.size).toEqual({ cssHeight: 600, cssWidth: 800, mode: 'viewport' });
		expect(out.png.size).toBeGreaterThan(0);
		expect(out.selection).toBe('a b');
	});

	it('an error keeps its words; a capture with no picture is an error', () => {
		expect(readCapture({ error: 'boom', ok: false })).toEqual({ kind: 'error', message: 'boom' });
		expect(readCapture({ ok: true }).kind).toBe('error');
	});

	it('says when the page was cut', () => {
		const out = readCapture({ ...ok, cut: true });

		expect(out.kind === 'picture' && out.cut).toBe(true);
	});
});

describe('an older Margin app', () => {
	it('is told to restart, in plain words, not shown the code word', () => {
		expect(readCapture({ error: 'unknown action markupCapture', ok: false })).toEqual({ kind: 'error', message: OLDER_APP_TEXT });
	});

	it('other failures keep their own message', () => {
		expect(readCapture({ error: 'no such tab', ok: false })).toEqual({ kind: 'error', message: 'no such tab' });
	});
});
