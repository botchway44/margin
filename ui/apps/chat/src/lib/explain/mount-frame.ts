// Shows a page in the visible box and watches it. The box comes from the one factory (sandbox.ts).
import { killFrame } from './kill.ts';
import { readFrameMessage } from './messages.ts';
import { createSandboxFrame } from './sandbox.ts';

export const MIN_HEIGHT = 120;
/** A page that sends nothing for this long (it sends its height every second) is frozen: the box is taken away. */
export const SILENT_MS = 5000;

export interface MountHooks {
	/** Called once when the page stopped responding; the box is already gone. */
	onFrozen: () => void;
	/** True while the card is still in the document; false stops everything. */
	isAlive: () => boolean;
}

/** Puts the box in `host`. Returns a function that removes it and stops the watching. */
export function mountFrame(host: HTMLElement, srcdoc: string, hooks: MountHooks): () => void {
	const frame = createSandboxFrame(srcdoc);

	let lastBeat = Date.now();

	const onMessage = (event: MessageEvent) => {
		const message = readFrameMessage(event, frame.contentWindow);

		if (!message) return;

		lastBeat = Date.now();

		if (message.kind === 'height' || message.kind === 'ready') {
			frame.style.height = `${Math.max(MIN_HEIGHT, message.height)}px`;
		}
	};
	const stop = () => {
		clearInterval(watchdog);
		window.removeEventListener('message', onMessage);
		frame.remove();
	};
	const watchdog = setInterval(() => {
		if (!hooks.isAlive()) {
			stop();
		} else if (Date.now() - lastBeat > SILENT_MS) {
			// frozen (an endless loop, say): end its process FIRST (a removed frame keeps running), then take the box away
			clearInterval(watchdog);
			void killFrame(frame.name).then(() => {
				stop();
				hooks.onFrozen();
			});
		}
	}, 1000);

	frame.setAttribute('data-testid', 'explain-frame');
	Object.assign(frame.style, { border: '0', display: 'block', height: `${MIN_HEIGHT}px`, width: '100%' });
	window.addEventListener('message', onMessage);
	host.appendChild(frame);

	return stop;
}
