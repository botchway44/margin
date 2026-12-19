/**
 * The Margin browser's frozen page for Select and ask (docs/plans/select-and-ask.md 3.6). The live page is a native view above the HTML, so the pill works
 * on a FROZEN picture of it: the desktop app takes the picture (a password field's value is never in the words). This file is the pure part: reading the
 * app's answers.
 */
import { isWebAddress } from '#lib/utils/ask/web.ts';

/** The page's own size in CSS pixels, and whether the picture is what was on screen or the whole page. */
export interface BrowserSize {
	cssWidth: number;
	cssHeight: number;
	mode: 'page' | 'viewport';
}

export type CapturedPage =
	| { kind: 'error'; message: string }
	| {
			kind: 'picture';
			png: Blob;
			width: number;
			height: number;
			size: BrowserSize;
			selection: string;
			title: string;
			url: string;
			/** the page was longer than the cap and was cut */
			cut: boolean;
	  };

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function bytes(base64: string): Blob {
	const raw = atob(base64);
	const out = new Uint8Array(raw.length);

	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);

	return new Blob([out], { type: 'image/png' });
}

/** What to show when the open Margin app is older than this page. */
export const OLDER_APP_TEXT = 'This needs the newer Margin app. Quit Margin, open it again, and try once more.';

/** An error that means the running Margin app is older than this page: an unknown action, or the old "there is no tab undefined" a build before the up-front check gave for one. */
export const isOlderAppError = (error: string): boolean => /^unknown action/i.test(error) || /there is no tab (undefined|NaN)/i.test(error);

/** The desktop app's answer to "take a picture of this page" (controller.js, action markupCapture; the action keeps its old name). */
export function readCapture(reply: Record<string, unknown>): CapturedPage {
	if (reply.ok !== true) {
		const error = text(reply.error);

		// an older Margin app does not know this action yet: say what to do, not the code word
		if (isOlderAppError(error)) return { kind: 'error', message: OLDER_APP_TEXT };

		return { kind: 'error', message: error || 'The page could not be captured.' };
	}

	const png = text(reply.png);
	const width = num(reply.width);
	const height = num(reply.height);

	if (!png || width <= 0 || height <= 0) return { kind: 'error', message: 'The page gave back no picture.' };

	// the address on a card is the tab's (the desktop app checks it); a capture that names anything but a web address is not trusted
	if (!isWebAddress(text(reply.url))) return { kind: 'error', message: 'Margin can only ask about a web page it opened, not this address.' };

	return {
		cut: reply.cut === true,
		height,
		kind: 'picture',
		png: bytes(png),
		selection: text(reply.selection),
		size: {
			cssHeight: num(reply.cssHeight) || height,
			cssWidth: num(reply.cssWidth) || width,
			mode: reply.mode === 'page' ? 'page' : 'viewport'
		},
		title: text(reply.title),
		url: text(reply.url),
		width
	};
}

export interface BrowserBridge {
	run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}
