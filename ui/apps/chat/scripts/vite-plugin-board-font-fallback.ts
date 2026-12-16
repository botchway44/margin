import type { Plugin } from 'vite';

/** where Excalidraw 0.18.1 looks LAST for a font it does not find in our own folder (ExcalidrawFontFace.ASSETS_FALLBACK_URL) */
const FALLBACK_HOST = 'https://esm.sh/';
/** the same lookup, answered by the app's own origin instead (it holds nothing there, so the lookup is a 404 and Excalidraw uses the system font) */
const OWN_ORIGIN = '${globalThis.location.origin}/board-assets-fallback/';

/** Replaces the esm.sh address inside the library's own code. Returns null when the code does not hold it. */
export function rewriteBoardFontFallback(code: string): string | null {
	return code.includes(FALLBACK_HOST) ? code.split(FALLBACK_HOST).join(OWN_ORIGIN) : null;
}

/**
 * The whiteboard must make no outside request (docs/SECURITY.md, The whiteboard). The Chinese font (12 MB) is not shipped, and for it the library always
 * builds a URL at esm.sh. Rewriting the address here means no request to that host is ever made: not by the desktop app, and not by a plain browser build.
 * The address sits inside a template literal in the library, so the replacement is a template expression.
 */
export function boardFontFallbackPlugin(): Plugin {
	return {
		name: 'board-font-fallback',
		enforce: 'pre',
		transform(code, id) {
			if (!id.includes('/@excalidraw/excalidraw/')) return null;

			const out = rewriteBoardFontFallback(code);

			return out === null ? null : { code: out, map: null };
		}
	};
}
