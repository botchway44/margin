// The ask toolbar's and the comment box's arithmetic and nothing else (no Electron): where the toolbar sits by default, how it is clamped inside the live area, how a saved spot (fractions)
// is turned back into pixels, how a drop is nudged clear of the comment box, and where the comment box goes next to the element it is about. Everything is in WINDOW pixels (the chat zoom `f`
// is already applied by the caller: sizes in, sizes out), and everything answers with finite numbers or says "hidden".
const GAP = 16; // the toolbar's bottom edge is this far (CSS px x zoom) above the live area's bottom
const MARGIN = 8; // the least room between the toolbar and any edge of the live area
const MIN_AREA = 88; // a live area shorter than this (CSS px) hides the toolbar
const POPOVER_GAP = 8; // between the element and its comment box

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const dim = (d) => Boolean(d) && finite(d.width) && finite(d.height) && d.width >= 0 && d.height >= 0;
const box = (b) => Boolean(b) && finite(b.x) && finite(b.y) && finite(b.width) && finite(b.height) && b.width >= 0 && b.height >= 0;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi < lo ? lo : hi);
const right = (b) => b.x + b.width;
const bottom = (b) => b.y + b.height;
const overlaps = (a, b) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

/** Is the live area tall enough (at the chat zoom `f`) for the toolbar at all? */
function fits(area, f = 1) {
	return box(area) && finite(f) && f > 0 && area.height >= MIN_AREA * f && area.width >= 1;
}

/** The default spot: horizontally centred, the bottom edge GAP above the area's bottom. `size` is the toolbar's box in window px. */
function defaultSpot(area, size, f = 1) {
	return clampSpot(area, size, { x: area.x + (area.width - size.width) / 2, y: bottom(area) - GAP * f - size.height }, f);
}

/** A spot kept inside the area with MARGIN to every edge (a toolbar wider or taller than the room is centred on it). */
function clampSpot(area, size, spot, f = 1) {
	const m = MARGIN * f;
	const loX = area.x + m;
	const loY = area.y + m;
	const hiX = right(area) - m - size.width;
	const hiY = bottom(area) - m - size.height;

	return { x: Math.round(hiX < loX ? area.x + (area.width - size.width) / 2 : clamp(spot.x, loX, hiX)), y: Math.round(hiY < loY ? area.y + (area.height - size.height) / 2 : clamp(spot.y, loY, hiY)) };
}

/** The spot as the toolbar's CENTRE in fractions of the area (what is kept: it keeps its place in proportion when the panel or the window changes size). */
function toFractions(area, size, spot) {
	return { fx: (spot.x + size.width / 2 - area.x) / area.width, fy: (spot.y + size.height / 2 - area.y) / area.height };
}

/** A saved spot back to pixels, clamped. Anything that is not two numbers from 0 to 1 is the default spot. */
function fromFractions(area, size, saved, f = 1) {
	if (!saved || !finite(saved.fx) || !finite(saved.fy) || saved.fx < 0 || saved.fx > 1 || saved.fy < 0 || saved.fy > 1) return defaultSpot(area, size, f);

	return clampSpot(area, size, { x: area.x + saved.fx * area.width - size.width / 2, y: area.y + saved.fy * area.height - size.height / 2 }, f);
}

/** `saved` as it may be read from a file: two numbers in 0..1, or null. */
function readFractions(raw) {
	return raw && finite(raw.fx) && finite(raw.fy) && raw.fx >= 0 && raw.fx <= 1 && raw.fy >= 0 && raw.fy <= 1 ? { fx: raw.fx, fy: raw.fy } : null;
}

/** The width (CSS px) the toolbar may take: its natural width, but never more than the area minus 2 x MARGIN. */
function fitWidth(natural, areaCssWidth) {
	return Math.max(0, Math.min(natural, areaCssWidth - 2 * MARGIN));
}

/** A toolbar box moved the least it takes to stop covering `avoid` (the comment box), inside the area; the box itself when nothing is covered or no clear spot exists. */
function nudgeClear(area, size, spot, avoid, f = 1) {
	if (!box(avoid) || !overlaps({ ...spot, width: size.width, height: size.height }, avoid)) return spot;

	const gap = 4 * f;
	const options = [
		{ x: spot.x, y: avoid.y - gap - size.height },
		{ x: spot.x, y: bottom(avoid) + gap },
		{ x: avoid.x - gap - size.width, y: spot.y },
		{ x: right(avoid) + gap, y: spot.y }
	]
		.map((o) => clampSpot(area, size, o, f))
		.filter((o) => !overlaps({ ...o, width: size.width, height: size.height }, avoid));

	if (!options.length) return spot;

	options.sort((a, b) => Math.hypot(a.x - spot.x, a.y - spot.y) - Math.hypot(b.x - spot.x, b.y - spot.y));

	return options[0];
}

/**
 * Where the comment box goes: under the element (its left edge on the element's), flipped above it when there is no room below, clamped inside the area, and never over `avoid` (the toolbar).
 * `anchor` is the element's box in window px. Null (hidden) when the element is not in the area at all, or the area is too small for the box.
 */
function popoverPlace(area, anchor, size, avoid = null, f = 1) {
	if (!box(area) || !box(anchor) || !dim(size) || !overlaps(area, anchor)) return null;

	const m = MARGIN * f;
	const gap = POPOVER_GAP * f;

	if (size.width > area.width - 2 * m || size.height > area.height - 2 * m) return null;

	const x = clamp(anchor.x, area.x + m, right(area) - m - size.width);
	const below = bottom(anchor) + gap;
	const above = anchor.y - gap - size.height;
	const roomBelow = below + size.height <= bottom(area) - m;
	const roomAbove = above >= area.y + m;
	const at = (y, side) => ({ x: Math.round(x), y: Math.round(y), side });
	const free = (p) => !box(avoid) || !overlaps({ x: p.x, y: p.y, width: size.width, height: size.height }, avoid);
	const tries = [];

	if (roomBelow) tries.push(at(below, 'below'));
	if (roomAbove) tries.push(at(above, 'above'));
	// no room on either side (a block that fills the area): over the element's own lower part, inside the area
	tries.push(at(clamp(below, area.y + m, bottom(area) - m - size.height), 'over'));

	return tries.find(free) ?? tries[0];
}

/** An element's box measured in the page's viewport (CSS px: l, t, r, b) to window px, from the page view's rectangle and the page's zoom factor. Null for anything that is not finite. */
function pageRectToWindow(rect, zoom, view) {
	if (!rect || ![rect.l, rect.t, rect.r, rect.b].every(finite) || !finite(zoom) || zoom <= 0 || !box(view)) return null;

	return { x: view.x + rect.l * zoom, y: view.y + rect.t * zoom, width: Math.max(0, (rect.r - rect.l) * zoom), height: Math.max(0, (rect.b - rect.t) * zoom) };
}

module.exports = { GAP, MARGIN, MIN_AREA, POPOVER_GAP, clampSpot, defaultSpot, fitWidth, fits, fromFractions, nudgeClear, overlaps, pageRectToWindow, popoverPlace, readFractions, toFractions };
