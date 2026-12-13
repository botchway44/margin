// The test before a drawing is shown: the same locked box, off screen, judged by what the page reports.
import { findEndlessLoop } from './endless-loop.ts';
import { judge, type Verdict } from './judge.ts';
import { killFrame } from './kill.ts';
import { type FrameMessage, readFrameMessage } from './messages.ts';
import { buildSrcdoc, createSandboxFrame } from './sandbox.ts';

/** The page must say it is ready within this long, or it is called an endless loop. */
export const HARD_LIMIT_MS = 4000;
/** After "ready", errors thrown later (a timer, an animation) are still counted for this long. */
export const GRACE_MS = 500;

export interface PreflightOptions {
	dark: boolean;
	/** The width the drawing will have, so it lays out the way it will be shown. */
	width: number;
}

// One hidden test at a time: a message with several drawings must not start them all together.
let queue: Promise<unknown> = Promise.resolve();

export function runPreflight(source: string, options: PreflightOptions): Promise<Verdict> {
	const turn = queue.then(() => runOne(source, options));

	queue = turn.catch(() => undefined);

	return turn;
}

function runOne(source: string, options: PreflightOptions): Promise<Verdict> {
	const built = buildSrcdoc(source, { dark: options.dark });

	if (!built.ok) return Promise.resolve({ error: built.reason, ok: false });

	// never RUN a page with a loop that cannot end: a frozen frame keeps burning a core until the app is restarted
	const loop = findEndlessLoop(source);

	if (loop) return Promise.resolve({ error: loop, ok: false });

	return new Promise((resolve) => {
		const frame = createSandboxFrame(built.srcdoc);
		const errors = new Set<string>();

		let ready: Extract<FrameMessage, { kind: 'ready' }> | null = null;
		let settled = false;
		let graceTimer: ReturnType<typeof setTimeout> | undefined;

		const finish = (verdict: Verdict) => {
			if (settled) return;

			settled = true;
			clearTimeout(hardTimer);
			clearTimeout(graceTimer);
			window.removeEventListener('message', onMessage);
			frame.remove();
			resolve(verdict);
		};
		const onMessage = (event: MessageEvent) => {
			const message = readFrameMessage(event, frame.contentWindow);

			if (!message) return;

			if (message.kind === 'error') errors.add(message.message);

			if (message.kind !== 'ready' || ready) return;

			ready = message;
			message.errors.forEach((e) => errors.add(e));
			graceTimer = setTimeout(() => {
				finish(judge({ controls: message.controls, elements: message.elements, errors: [...errors], height: message.height }, built.expectControl));
			}, GRACE_MS);
		};
		const hardTimer = setTimeout(() => {
			// out of time: end the frame's process (a removed frame keeps running), then fail
			void killFrame(frame.name).then(() => {
				finish({ error: 'The page never finished loading (probably an endless loop).', ok: false });
			});
		}, HARD_LIMIT_MS);

		frame.setAttribute('aria-hidden', 'true');
		frame.tabIndex = -1;
		Object.assign(frame.style, {
			border: '0',
			height: '600px',
			left: '-10000px',
			pointerEvents: 'none',
			position: 'fixed',
			top: '0',
			width: `${Math.max(240, Math.round(options.width))}px`
		});
		window.addEventListener('message', onMessage);
		document.body.appendChild(frame);
	});
}
