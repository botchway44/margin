// The agent cursor's arithmetic and nothing else (no Electron): where a page point lands in the window, how long a glide takes, and its frames.
// Everything here answers with finite numbers or says "not drawn": the cursor view is only ever given numbers.
const BOX = 56; // the cursor's own view: tight around the arrow and the ring, so it never blocks the person's pointer anywhere else
const GLIDE_MIN_MS = 90;
const GLIDE_MAX_MS = 180; // the most any action is held up for the cursor
const FRAME_MS = 16;

const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * A point in the page (CSS px from the page's top left) -> a point in the window the page view sits in.
 * `zoom` is the page's own zoom factor, `view` its rectangle in the window. A point outside the viewport is not drawn.
 */
function toWindow(point, zoom, view) {
	const none = { x: 0, y: 0, drawn: false };

	if (!point || !finite(point.x) || !finite(point.y) || !finite(zoom) || zoom <= 0) return none;
	if (!view || !finite(view.x) || !finite(view.y) || !(view.width >= 1) || !(view.height >= 1)) return none;
	const px = point.x * zoom;
	const py = point.y * zoom;

	if (px < 0 || py < 0 || px > view.width || py > view.height) return none;

	return { x: Math.round(view.x + Math.min(px, view.width - 1)), y: Math.round(view.y + Math.min(py, view.height - 1)), drawn: true };
}

/** How long a glide of `dist` window px takes: nothing for no distance or reduced motion, else 90 to 180 ms. */
function glideMs(dist, reduced) {
	if (reduced === true || !finite(dist) || dist < 1) return 0;

	return Math.min(GLIDE_MAX_MS, Math.max(GLIDE_MIN_MS, Math.round(GLIDE_MIN_MS + 0.12 * dist)));
}

/** The points a glide passes through (ease-out), the last one exactly `to`. One frame when there is no time. */
function frames(from, to, ms) {
	if (!(ms > 0)) return [{ x: to.x, y: to.y }];
	const count = Math.max(2, Math.min(12, Math.round(ms / FRAME_MS)));
	const out = [];

	for (let i = 1; i <= count; i++) {
		const t = i / count;
		const eased = 1 - (1 - t) ** 3;

		out.push(i === count ? { x: to.x, y: to.y } : { x: Math.round(from.x + (to.x - from.x) * eased), y: Math.round(from.y + (to.y - from.y) * eased) });
	}

	return out;
}

/** The cursor view's rectangle for a window point: centred on it, kept inside `view`; `tip` is where the point sits inside the box. Null when the view is too small. */
function boxAt(point, view) {
	if (!view || view.width < BOX || view.height < BOX) return null;
	const x = Math.min(Math.max(point.x - BOX / 2, view.x), view.x + view.width - BOX);
	const y = Math.min(Math.max(point.y - BOX / 2, view.y), view.y + view.height - BOX);

	return { bounds: { x, y, width: BOX, height: BOX }, tip: { x: point.x - x, y: point.y - y } };
}

module.exports = { BOX, GLIDE_MAX_MS, GLIDE_MIN_MS, boxAt, frames, glideMs, toWindow };
