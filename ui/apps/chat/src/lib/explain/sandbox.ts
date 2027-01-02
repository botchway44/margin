// THE one place that builds the locked box. The chat component, the code preview dialog (preview.ts), the hidden test run, the eval and the e2e all take
// the attribute, the policy and the page builder from here. Read this file and plan docs/plans/interactive-explanations.md.
// Only relative imports and erasable TypeScript, so Node loads this very file.
import { baseCss,HELPERS_JS, REPORTER_JS } from './page-runtime.ts';
import { sanitizeParts } from './sanitize.ts';

/** The ONLY permission the frame gets. Never add allow-same-origin, allow-forms, allow-popups, allow-top-navigation*, allow-downloads or allow-modals. */
export const SANDBOX_ATTR = 'allow-scripts';

/**
 * What the page may load or do: its own scripts (only those carrying this page's one-time nonce), inline style, data images,
 * nothing else. NOT 'unsafe-inline' for script: that would also allow a `javascript:` address on a frame the page makes inside
 * itself, whose first blank page the app cannot reach before a script runs (a way around the WebRTC removal in desktop/preload.js).
 * Without it, a frame made inside the page inherits the policy and the browser refuses `javascript:` and inline handlers (on* attributes).
 * Written by us, first in the page.
 */
export function cspFor(nonce: string): string {
	return `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'`;
}

/**
 * The SECOND policy. `script-src 'nonce-X'` alone lets a script load from ANY address when its tag carries the nonce, and the page's own scripts can
 * read the nonce (`document.currentScript.nonce`): a script element with a remote src, `import(url)`, `<link rel=modulepreload nonce=...>` and
 * `<link rel=preload as=script nonce=...>` all reached the network (proven in Electron 38.8.6). The browser enforces EVERY policy it is given: an
 * inline script runs because it carries the nonce AND is inline; a script with an address fails this one, which lists no addresses.
 * The first policy still refuses `javascript:` frames and inline handlers.
 */
export const SCRIPT_INLINE_ONLY_CSP = "script-src 'unsafe-inline'";

/** Both policies as two meta elements, the second right after the first, before anything from the model. */
export function policyMetas(nonce: string): string {
	return `<meta http-equiv="Content-Security-Policy" content="${cspFor(nonce)}">\n<meta http-equiv="Content-Security-Policy" content="${SCRIPT_INLINE_ONLY_CSP}">`;
}

/** A one-time value for one page: 16 random bytes. */
export function newNonce(): string {
	const bytes = new Uint8Array(16);

	globalThis.crypto.getRandomValues(bytes);

	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Longest page we accept, in characters. */
export const MAX_SOURCE_CHARS = 40_000;

/**
 * Turns a page drawn for white into a dark one: lightness is flipped, then the hue turned back so red stays red. It works on CSS, SVG and canvas alike,
 * whatever colours the model picked. .96, not 1, so white lands on the app's near-black. Pictures are flipped a second time, back to themselves.
 */
const DARKEN_CSS = 'html{background:#fff;filter:invert(.96) hue-rotate(180deg);min-height:100%}img,svg image{filter:invert(1) hue-rotate(180deg)}';

export type Built = { expectControl: boolean; ok: true; srcdoc: string } | { ok: false; reason: string };

/** The page sets a colour of its own (CSS, an SVG attribute, a style or canvas property). */
const PICKS_COLOURS = /(background|color)\s*[:=]|(fill|stroke)(Style)?\s*[:=]/i;

/** The whole page for the frame: our policy first, then our code, then the model's cleaned page. */
export function buildSrcdoc(source: string, options: { dark?: boolean } = {}): Built {
	if (!source.trim()) return { ok: false, reason: 'The model sent an empty page.' };

	if (source.length > MAX_SOURCE_CHARS) {
		return { ok: false, reason: `This drawing is too big to show (the limit is ${MAX_SOURCE_CHARS.toLocaleString('en-US')} characters).` };
	}

	const nonce = newNonce();
	const parts = sanitizeParts(source, nonce);
	// the model is not told the theme, so colours it picks are picked for a white page: in dark mode such a page is drawn that way and then
	// turned dark as a whole (DARKEN_CSS). A page with no colours of its own already uses the dark ones.
	const darken = options.dark === true && PICKS_COLOURS.test(source);
	const srcdoc = [
		'<!doctype html>',
		'<html><head>',
		policyMetas(nonce),
		'<meta charset="utf-8">',
		`<style>${baseCss(options.dark === true && !darken)}${darken ? DARKEN_CSS : ''}</style>`,
		`<script nonce="${nonce}">${REPORTER_JS}</script>`,
		`<script nonce="${nonce}">${HELPERS_JS}</script>`,
		parts.head,
		'</head><body>',
		parts.body,
		'</body></html>'
	].join('\n');

	return { expectControl: /<(input|button|select|textarea)\b|\b(slider|stepper)\s*\(/i.test(source), ok: true, srcdoc };
}

/** A name only the app knows for one frame: the main process finds the frame by it when it must end the frame's process. */
export function newFrameName(): string {
	const bytes = new Uint8Array(8);

	globalThis.crypto.getRandomValues(bytes);

	return `explain-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The frame, made the one way: sandbox, no referrer, the page as srcdoc. Not yet in the document.
 * A drawing frame gets a name only the app knows (the main process finds it by that name to end its process); the code preview frame
 * (`kind: 'preview'`) gets a name the main process does not record, and its own title.
 */
export function createSandboxFrame(srcdoc: string, doc: Document = document, options: { kind?: 'drawing' | 'preview'; title?: string } = {}): HTMLIFrameElement {
	const frame = doc.createElement('iframe');

	frame.setAttribute('sandbox', SANDBOX_ATTR);
	frame.setAttribute('referrerpolicy', 'no-referrer');
	frame.setAttribute('title', options.title ?? 'Interactive drawing made by the model');
	frame.name = options.kind === 'preview' ? newFrameName().replace('explain-', 'preview-') : newFrameName();
	frame.srcdoc = srcdoc;

	return frame;
}
