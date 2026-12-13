// THE one place that builds the locked box. The chat component, the hidden test run, the eval and the e2e all take
// the attribute, the policy and the page builder from here. Read this file and plan docs/plans/interactive-explanations.md.
// Only relative imports and erasable TypeScript, so Node loads this very file.
import { baseCss,HELPERS_JS, REPORTER_JS } from './page-runtime.ts';
import { sanitizeParts } from './sanitize.ts';

/** The ONLY permission the frame gets. Never add allow-same-origin, allow-forms, allow-popups, allow-top-navigation*, allow-downloads or allow-modals. */
export const SANDBOX_ATTR = 'allow-scripts';

/** What the page may load or do: inline script and style, data images, nothing else. Written by us, first in the page. */
export const CSP =
	"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'";

/** Longest page we accept, in characters. */
export const MAX_SOURCE_CHARS = 40_000;

export type Built = { expectControl: boolean; ok: true; srcdoc: string } | { ok: false; reason: string };

/** The whole page for the frame: our policy first, then our code, then the model's cleaned page. */
export function buildSrcdoc(source: string, options: { dark?: boolean } = {}): Built {
	if (!source.trim()) return { ok: false, reason: 'The model sent an empty page.' };

	if (source.length > MAX_SOURCE_CHARS) {
		return { ok: false, reason: `This drawing is too big to show (the limit is ${MAX_SOURCE_CHARS.toLocaleString('en-US')} characters).` };
	}

	const parts = sanitizeParts(source);
	const srcdoc = [
		'<!doctype html>',
		'<html><head>',
		`<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
		'<meta charset="utf-8">',
		`<style>${baseCss(options.dark === true)}</style>`,
		`<script>${REPORTER_JS}</script>`,
		`<script>${HELPERS_JS}</script>`,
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

/** The frame, made the one way: sandbox, no referrer, the page as srcdoc. Not yet in the document. */
export function createSandboxFrame(srcdoc: string, doc: Document = document): HTMLIFrameElement {
	const frame = doc.createElement('iframe');

	frame.setAttribute('sandbox', SANDBOX_ATTR);
	frame.setAttribute('referrerpolicy', 'no-referrer');
	frame.setAttribute('title', 'Interactive drawing made by the model');
	frame.name = newFrameName();
	frame.srcdoc = srcdoc;

	return frame;
}
