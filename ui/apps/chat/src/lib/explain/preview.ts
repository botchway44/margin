// The page for the CODE PREVIEW dialog: HTML a model (or a person) wrote, shown full screen. It uses the SAME box as an explanation
// (sandbox.ts: the one attribute, the one policy with a fresh nonce per page, the one frame factory) and the same cleaning (sanitize.ts).
// What a preview needs and gets: its own inline style and scripts, data images, inline handlers (rewritten, see below). What it does not get:
// anything from the internet. A preview that asked for something is told so in one line (the dialog shows it).
// Only relative imports and erasable TypeScript, so Node loads this very file.
import { BLOCKED_REPORTER_JS, WEBRTC_STRIP_JS } from './page-runtime.ts';
import { createSandboxFrame, newNonce, policyMetas } from './sandbox.ts';
import { type CleanReport, type InlineHandler, sanitizeParts } from './sanitize.ts';

/** The one line the dialog shows when the preview asked for something from the internet. */
export const PREVIEW_BLOCKED_NOTE = "This preview can't load things from the internet.";

export interface BuiltPreview {
	/** True when the cleaning removed something that loads from the internet. The page itself may report more at run time. */
	blocked: boolean;
	srcdoc: string;
}

// A handler's text goes inside a script of ours, so it must not be able to end that script.
function escapeForScript(code: string): string {
	return code.replace(/<(\/script)/gi, '<\\$1').replace(/<!--/g, '<\\!--');
}

/**
 * An inline handler (`onclick="go()"`) cannot run under the page's policy (no 'unsafe-inline' for script). It is turned into a script that carries
 * the page's nonce and does `addEventListener` on the element, the same code as before: `this` is the element, `event` is the event, a `false`
 * answer cancels the default action. Each handler is its own script, so one with a mistake does not stop the others. The policy still applies to it.
 */
function handlerScript(handler: InlineHandler, nonce: string): string {
	const target = `__pvEl.tagName==="BODY"&&("${handler.event}"==="load"||"${handler.event}"==="resize")?window:__pvEl`;
	const body = `var __pvEl=document.querySelector('[data-pv-h="${handler.element}"]');if(!__pvEl)return;(${target}).addEventListener("${handler.event}",function(event){var __pvR=(function(){\n${escapeForScript(handler.code)}\n}).call(this);if(__pvR===false)event.preventDefault()});`;

	return `<script nonce="${nonce}">(function(){${body}})();</script>`;
}

/** The whole preview page: our policy first, then our two small scripts, then the cleaned page of the model. */
export function buildPreviewSrcdoc(source: string): BuiltPreview {
	const nonce = newNonce();
	const report: CleanReport = { blocked: false, handlers: [], marked: 0 };
	const parts = sanitizeParts(source, nonce, report);
	const srcdoc = [
		'<!doctype html>',
		'<html><head>',
		policyMetas(nonce),
		'<meta charset="utf-8">',
		`<script nonce="${nonce}">${WEBRTC_STRIP_JS}${BLOCKED_REPORTER_JS}</script>`,
		parts.head,
		'</head>',
		`<body${parts.bodyAttrs ? ` ${parts.bodyAttrs}` : ''}>`,
		parts.body,
		(report.handlers ?? []).map((h) => handlerScript(h, nonce)).join('\n'),
		'</body></html>'
	].join('\n');

	return { blocked: report.blocked, srcdoc };
}

/** True when `data` (from a message event of the preview frame) is the page saying its policy refused something. */
export function isBlockedMessage(data: { kind?: string } | null): boolean {
	return data !== null && typeof data === 'object' && data.kind === 'blocked';
}

/**
 * Puts the preview of `source` in `host` (the one frame factory, class `code-preview-iframe`). `onBlocked` is called when the page says its policy
 * refused something. Returns the function that removes the frame. `blocked` is what the cleaning already found.
 */
export function mountPreview(host: HTMLElement, source: string, title: string, onBlocked: () => void): { blocked: boolean; stop: () => void } {
	const built = buildPreviewSrcdoc(source);
	const frame = createSandboxFrame(built.srcdoc, document, { kind: 'preview', title });
	const onMessage = (event: MessageEvent) => {
		if (event.source === frame.contentWindow && isBlockedMessage(event.data)) onBlocked();
	};

	frame.className = 'code-preview-iframe';
	window.addEventListener('message', onMessage);
	host.replaceChildren(frame);

	return {
		blocked: built.blocked,
		stop: () => {
			window.removeEventListener('message', onMessage);
			frame.remove();
		}
	};
}
