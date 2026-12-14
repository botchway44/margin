/**
 * The Margin browser as a Mark up surface (docs/plans/annotate.md 5.1). The live page is a native view above the HTML, so Mark up works on a
 * FROZEN picture of it: the desktop app takes the picture (and refuses on a page with a password box), the layer marks it, and Send asks the
 * page, once, what words sit under each mark. This file is the pure part: reading the app's answers and turning marks into points on the page.
 */
import { isWebAddress } from '#lib/utils/ask/web.ts';
import { type Surface, type SurfaceWords } from '#lib/stores/annotate.svelte.ts';
import { type Mark, type Point, pointsOf } from '#lib/utils/annotate/model.ts';

/** The page's own size in CSS pixels, and whether the picture is what was on screen or the whole page. */
export interface BrowserSize {
	cssWidth: number;
	cssHeight: number;
	mode: 'page' | 'viewport';
}

export type CapturedPage =
	| { kind: 'error'; message: string }
	| { kind: 'password' }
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

/** The desktop app's answer to "take a picture of this page" (controller.js, action markupCapture). */
export function readCapture(reply: Record<string, unknown>): CapturedPage {
	if (reply.password === true) return { kind: 'password' };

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

export type AskedPoint =
	| { id: string; kind: 'box'; x: number; y: number; w: number; h: number }
	| { id: string; kind: 'point'; x: number; y: number };

export interface ContextRequest {
	origin: 'page' | 'viewport';
	marks: AskedPoint[];
}

function bounds(points: Point[]) {
	const xs = points.map((p) => p.x);
	const ys = points.map((p) => p.y);

	return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Marks are fractions of the picture; the page is asked in CSS pixels. A box and a pen ask about an area, the rest about one point. */
export function contextRequest(marks: Mark[], size: BrowserSize): ContextRequest {
	const px = (p: Point) => ({ x: p.x * size.cssWidth, y: p.y * size.cssHeight });
	const out: AskedPoint[] = marks.map((m): AskedPoint => {
		if (m.kind === 'note' || m.kind === 'step' || m.kind === 'text') return { id: m.id, kind: 'point', ...px(m.at) };

		if (m.kind === 'arrow' || m.kind === 'line') return { id: m.id, kind: 'point', ...px(m.to) };

		const b = bounds(pointsOf(m));

		return { h: b.h * size.cssHeight, id: m.id, kind: 'box', w: b.w * size.cssWidth, x: b.x * size.cssWidth, y: b.y * size.cssHeight };
	});

	return { marks: out, origin: size.mode };
}

/** The page's answer to "what words are under these marks". A password page, or any odd answer, gives no words. */
export function readWords(reply: Record<string, unknown>): SurfaceWords {
	if (reply.password === true) return { covered: {}, password: true, selection: '' };

	const covered: Record<string, string> = {};

	if (reply.ok === true && Array.isArray(reply.marks)) {
		for (const m of reply.marks) {
			if (typeof m === 'object' && m !== null && 'id' in m && 'text' in m && typeof m.id === 'string' && typeof m.text === 'string' && m.text) {
				covered[m.id] = m.text;
			}
		}
	}

	return { covered, password: false, selection: reply.ok === true ? text(reply.selection) : '' };
}

export interface BrowserBridge {
	run: (action: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** The frozen page as a surface. `release` puts the live page back (the layer calls it however it closes). */
export function browserSurface(picture: Extract<CapturedPage, { kind: 'picture' }>, tab: number, bridge: BrowserBridge, release: () => void): Surface {
	const label = picture.title || picture.url || 'Web page';

	return {
		key: `browser:${tab}:${picture.url}:${picture.width}x${picture.height}:${picture.png.size}`,
		kind: 'browser',
		kindLabel: 'a page in the Margin browser',
		load: () => Promise.resolve({ height: picture.height, picture: picture.png, width: picture.width }),
		notice: picture.cut ? 'The page was long, so the picture was scaled down.' : '',
		release,
		selected: picture.selection,
		source: picture.url,
		title: label,
		words: async (marks) => readWords(await bridge.run('marksContext', { ...contextRequest(marks, picture.size), tab }))
	};
}
