'use strict';
// A picture of a region of MARGIN'S OWN main window (docs/plans/select-and-ask.md 3.9, S6): what the person sees in the side panel, so Area and Draw
// work on text, Word files and logs, which are words in the page and not a picture. It asks the main window's own web contents for its own pixels
// (`capturePage`), so it needs no Screen Recording permission and can see nothing that is not Margin's window: no `desktopCapturer`, no `screen`, no
// other window, no whole-screen picture. Only the main window's chat page may ask (lock-down.js: a frame inside the page never can), the region is cut
// back to the side panel the page reports and to the window itself, and a side is capped. test/capture.test.js asserts all of it.
const { fromChatPage } = require('./lock-down');

/** The longest side asked for, in window pixels (a side panel is far smaller; this only stops a request for a huge picture). */
const MAX_SIDE = 4096;
/** Smaller than this either way is not a region someone is looking at. */
const MIN_SIDE = 8;

const whole = (n) => Number.isFinite(n);

/** `{ x, y, width, height }` of finite numbers, or null. */
function rectOf(value) {
	if (!value || typeof value !== 'object') return null;

	const { x, y, width, height } = value;

	return [x, y, width, height].every((n) => typeof n === 'number' && whole(n)) ? { x, y, width, height } : null;
}

/**
 * The region cut back to the panel the page reports (`within`, when it gives one) and to the window's own content size, in whole pixels, with each side
 * capped. null when nothing is left or what is left is tiny.
 */
function clampRect(rect, within, content) {
	const panel = within === undefined ? null : rectOf(within);

	if (within !== undefined && !panel) return null;

	const left = Math.max(rect.x, panel ? panel.x : 0, 0);
	const top = Math.max(rect.y, panel ? panel.y : 0, 0);
	const right = Math.min(rect.x + rect.width, panel ? panel.x + panel.width : Infinity, content[0]);
	const bottom = Math.min(rect.y + rect.height, panel ? panel.y + panel.height : Infinity, content[1]);
	const x = Math.round(left);
	const y = Math.round(top);
	const width = Math.min(MAX_SIDE, Math.round(right) - x);
	const height = Math.min(MAX_SIDE, Math.round(bottom) - y);

	return width >= MIN_SIDE && height >= MIN_SIDE ? { x, y, width, height } : null;
}

/** @param {() => (import('electron').BrowserWindow | null)} getWindow the main window, looked up each time */
function createCapture(getWindow) {
	// one capture at a time for the window: a page that asks again before the last one is back is told no (a picture of the whole window is not cheap)
	let busy = false;

	return {
		/** `args` is `{ x, y, width, height, within? }` in the page's own pixels. Answers `{ ok, url, width, height }` (the picture's own size) or `{ ok: false, error }`. */
		async panel(event, args) {
			const win = getWindow();

			if (!fromChatPage(win, event)) return { ok: false, error: 'not allowed' };

			// The page measures in CSS pixels (getBoundingClientRect, innerWidth). capturePage and getContentSize count the WINDOW's pixels, which are the
			// page's zoom factor times bigger (View > Zoom In / Out). Without this a zoomed page is pictured from another part of the window. The display's
			// own scale (Retina) is not in this: Electron's rect is in device-independent pixels, and the picture comes back at the device's size.
			const zoom = win.webContents.getZoomFactor();
			const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
			const grow = (r) => (r && typeof r === 'object' && ['x', 'y', 'width', 'height'].every((k) => typeof r[k] === 'number') ? { x: r.x * scale, y: r.y * scale, width: r.width * scale, height: r.height * scale } : r);
			const rect = rectOf(grow(args));
			const within = args && args.within !== undefined ? grow(args.within) : undefined;
			const region = rect && clampRect(rect, within, win.getContentSize());

			if (!region) return { ok: false, error: 'nothing to picture there' };

			if (busy) return { ok: false, error: 'a picture is already being taken' };

			busy = true;

			try {
				const content = win.getContentSize();
				const image = await win.webContents.capturePage(region);

				// the zoom or the window's size changed while the picture was being made: it is of another place than the one measured, so it is not given
				const again = win.webContents.getZoomFactor();
				const now = win.getContentSize();

				if ((Number.isFinite(again) && again > 0 ? again : 1) !== scale || now[0] !== content[0] || now[1] !== content[1]) return { ok: false, error: 'the window changed while the picture was taken' };

				const size = image.getSize();

				return { ok: true, url: `data:image/png;base64,${image.toPNG().toString('base64')}`, width: size.width, height: size.height };
			} catch {
				return { ok: false, error: 'the picture could not be taken' };
			} finally {
				busy = false;
			}
		}
	};
}

module.exports = { createCapture, clampRect, MAX_SIDE };
