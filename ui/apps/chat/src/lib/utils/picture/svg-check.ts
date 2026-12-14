/**
 * Reads an SVG the way the browser will, then lets only plain drawing through (docs/ASK.md, Pictures). The text is PARSED first (entities, prefixes, CDATA and
 * comments are resolved by the XML parser, which loads nothing), and the judgement is made on the parsed tree: an allow-list of SVG elements, and the
 * decoded value of every attribute. A search of the raw text cannot do this, because the browser reads XML first and CSS after (`&#100;ata:`, `u&#114;l(`,
 * `ur<![CDATA[l(`, `u\72l(` all mean what they look like once decoded).
 *
 * Refused (the whole SVG): a parse error, a root that is not an svg in the SVG namespace, any element outside the list (image, feImage, foreignObject,
 * script, set, animate*, an element of another namespace outside metadata and the editors' own), an href that is not `#...`, any `data:`, any `url(` that
 * is not `url(#...)`, image-set() and the other CSS functions that fetch, a backslash (a CSS escape) or an `@` rule in a style, and a size set by style.
 * Text inside <text>, <title> and <desc> is drawn or ignored, never read as an address, so it is not searched.
 */
import type { PictureInfo } from '#lib/utils/picture/image-header.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Plain drawing: shapes, text, paint servers, clip and mask, symbols and filters (but not feImage), metadata and style (checked below). */
const ELEMENTS = new Set(
	[
		'svg', 'g', 'defs', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath', 'title', 'desc', 'metadata', 'style', 'switch', 'a', 'use',
		'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask', 'symbol', 'marker', 'filter',
		'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood', 'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR',
		'feGaussianBlur', 'feMerge', 'feMergeNode', 'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence'
	]
);

/** Namespaces an editor leaves in an SVG: never drawn, their values never read as addresses. */
const EDITOR_NS = [
	'http://www.inkscape.org/namespaces/inkscape',
	'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
	'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
	'http://purl.org/dc/elements/1.1/',
	'http://creativecommons.org/ns#',
	'http://purl.org/dc/dcmitype/'
];

const LENGTH = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|in|cm|mm|em|ex|%)?\s*$/;
const TO_PX: Record<string, number> = { cm: 96 / 2.54, em: 16, ex: 8, in: 96, mm: 96 / 25.4, pc: 16, pt: 4 / 3, px: 1 };
/** CSS functions that fetch a picture */
const FETCHING = /(?:^|[^a-z0-9_-])(?:-webkit-)?(?:image-set|cross-fade|image|src|element|paint)\(/i;

/** A length in pixels: 0 for a percent or "auto" (it follows the viewBox), null for anything this does not understand. */
function lengthPx(value: string | null): number | null {
	if (value === null || value.trim() === 'auto') return 0;

	const m = LENGTH.exec(value);

	if (!m) return null;

	if (m[2] === '%') return 0;

	const n = Math.ceil(Math.abs(Number(m[1])) * (TO_PX[m[2] ?? 'px'] ?? 1));

	return Number.isNaN(n) ? null : n;
}

/** CSS (a style element, a style attribute or a presentation attribute), as the parser has decoded it: no way to name an address that is not in this file. */
function cssIsPlain(css: string): boolean {
	if (css.includes('\\') || css.includes('@') || FETCHING.test(css)) return false;

	for (const m of css.matchAll(/url\(/gi)) {
		if (!/^\s*["']?\s*#/.test(css.slice((m.index ?? 0) + 4))) return false;
	}

	return true;
}

/** One attribute value, decoded: an address is only ever `#...`, nothing is `data:`, CSS is plain. */
function valueIsPlain(name: string, value: string): boolean {
	if (/data\s*:/i.test(value)) return false;

	if (name === 'href' && !value.trim().startsWith('#')) return false;

	return cssIsPlain(value);
}

const inMetadata = (el: Element) => {
	for (let up = el.parentElement; up; up = up.parentElement) if (up.namespaceURI === SVG_NS && up.localName === 'metadata') return true;

	return false;
};

const UNSAFE: PictureInfo = { animated: false, height: 0, type: 'svg', unsafe: true, width: 0 };

/**
 * What an SVG says, or null when the text is not an SVG at all (so the caller says "not a picture"). An SVG that is, but is not plain drawing, comes back
 * `unsafe`; its size is the root's width and height with their units (or the viewBox), and 0 x 0 when it says none.
 */
export function readSvg(text: string): PictureInfo | null {
	// the parser is the browser's own; without one (a test without a browser) nothing can be judged, so nothing is opened
	if (typeof DOMParser === 'undefined') return /<svg[\s/>]/i.test(text) ? UNSAFE : null;

	const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
	const root = doc.documentElement;

	if (doc.getElementsByTagName('parsererror').length > 0) return /<svg[\s/>]/i.test(text) ? UNSAFE : null;

	if (!root || root.localName !== 'svg') return null;

	if (root.namespaceURI !== SVG_NS) return UNSAFE;

	for (const el of doc.getElementsByTagName('*')) {
		const meta = inMetadata(el);

		if (el.namespaceURI !== SVG_NS) {
			// another namespace is never drawn; it is allowed only as metadata or an editor's own, and only if every SVG element under it is checked as usual
			if (meta || (el.namespaceURI && EDITOR_NS.includes(el.namespaceURI))) continue;

			return UNSAFE;
		}

		if (!ELEMENTS.has(el.localName)) return UNSAFE;

		for (const attr of el.attributes) {
			if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) continue;

			if (!valueIsPlain(attr.localName, attr.value)) return UNSAFE;
		}

		if (el.localName === 'style' && !cssIsPlain(el.textContent ?? '')) return UNSAFE;
	}

	if (/(?:^|[;\s])(?:width|height)\s*:/i.test(root.getAttribute('style') ?? '')) return UNSAFE;

	const w = lengthPx(root.getAttribute('width'));
	const h = lengthPx(root.getAttribute('height'));

	if (w === null || h === null) return UNSAFE;

	const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
	const view = box.length === 4 && box.every(Number.isFinite);

	return { animated: false, height: h || (view ? Math.abs(box[3]) : 0), type: 'svg', width: w || (view ? Math.abs(box[2]) : 0) };
}
