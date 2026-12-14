/**
 * Reads an SVG the way the browser will, then lets only plain drawing through (docs/ASK.md, Pictures). The text is PARSED first (entities, prefixes, CDATA and
 * comments are resolved by the XML parser, which loads nothing), and the judgement is made on the parsed tree: an allow-list of SVG elements, and the
 * decoded value of every attribute. A search of the raw text cannot do this, because the browser reads XML first and CSS after (`&#100;ata:`, `u&#114;l(`,
 * `ur<![CDATA[l(`, `u\72l(` all mean what they look like once decoded).
 *
 * Refused (the whole SVG): a parse error, a root that is not an svg in the SVG namespace, any element outside the list (image, feImage, foreignObject,
 * script, set, animate*), any processing instruction (an xml-stylesheet pulls CSS in), any element of a namespace that is not an editor's own (even inside
 * metadata), any event-handler attribute (a name starting with `on`), an href that is not `#...`, any `data:`, any `url(` that is not `url(#...)`, image-set() and the other CSS functions that fetch, a backslash (a CSS escape) or an `@` rule in a style, and a size set by style.
 * Text inside <text>, <title> and <desc> is drawn or ignored, never read as an address, so it is not searched. Attribute NAMES are an allow-list too (ATTRIBUTES below: presentation, geometry, filter and paint-server
 * attributes, `id`/`class`/`style`, `xlink:href`, `xml:space`/`xml:lang`, `data-*`/`aria-*` and an editor's own namespaces), so a name the browser gives a meaning later is refused until it is added here. Any name starting with `on` stays refused first.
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

const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** Attribute names (no namespace) of plain drawing. An event handler is not here and is also refused by name before this list is read. */
const ATTRIBUTES = new Set(
	(
		'id class style lang tabindex role version baseProfile href target media type title zoomAndPan systemLanguage requiredFeatures requiredExtensions externalResourcesRequired ' +
		// geometry and text placement
		'x y x1 y1 x2 y2 cx cy r rx ry fx fy fr width height d points pathLength viewBox preserveAspectRatio transform transform-origin transform-box patternTransform gradientTransform ' +
		'gradientUnits patternUnits patternContentUnits spreadMethod offset markerWidth markerHeight markerUnits refX refY orient clipPathUnits maskUnits maskContentUnits primitiveUnits filterUnits filterRes ' +
		'dx dy rotate textLength lengthAdjust startOffset method spacing side ' +
		// filters
		'in in2 result mode operator k1 k2 k3 k4 values tableValues slope intercept amplitude exponent order kernelMatrix divisor bias targetX targetY edgeMode kernelUnitLength preserveAlpha radius stdDeviation scale ' +
		'xChannelSelector yChannelSelector surfaceScale diffuseConstant specularConstant specularExponent limitingConeAngle pointsAtX pointsAtY pointsAtZ z azimuth elevation baseFrequency numOctaves seed stitchTiles ' +
		// presentation
		'fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color display visibility overflow clip clip-path clip-rule ' +
		'mask filter marker marker-start marker-mid marker-end font font-family font-size font-size-adjust font-stretch font-style font-variant font-weight text-anchor text-decoration text-rendering text-overflow letter-spacing word-spacing ' +
		'writing-mode direction unicode-bidi dominant-baseline alignment-baseline baseline-shift stop-color stop-opacity flood-color flood-opacity lighting-color color-interpolation color-interpolation-filters color-rendering ' +
		'mask-type shape-rendering image-rendering paint-order vector-effect mix-blend-mode isolation pointer-events cursor white-space enable-background glyph-orientation-horizontal glyph-orientation-vertical kerning'
	).split(' ')
);

/** `data-*` (Illustrator, Figma) and `aria-*` hold words only; their VALUES are still read below like any other. */
const OPEN_NAMES = /^(?:data|aria)-[a-z0-9_.-]+$/i;

/** Namespaced attributes of plain drawing: xlink's references and labels, and xml:space and xml:lang. */
const XLINK_NAMES = new Set(['actuate', 'arcrole', 'href', 'role', 'show', 'title', 'type']);

/** Whether the attribute may stay: by its namespace (none, xlink, xml or an editor's own) and then its name. */
function attributeAllowed(attr: Attr): boolean {
	const ns = attr.namespaceURI;

	if (ns === null) return ATTRIBUTES.has(attr.localName) || OPEN_NAMES.test(attr.localName);

	if (ns === XLINK_NS) return XLINK_NAMES.has(attr.localName);

	if (ns === XML_NS) return attr.localName === 'space' || attr.localName === 'lang';

	return EDITOR_NS.includes(ns);
}

/** Namespaces an editor leaves in an SVG: never drawn, their values never read as addresses. */
const EDITOR_NS = [
	'http://www.inkscape.org/namespaces/inkscape',
	'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
	'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
	'http://purl.org/dc/elements/1.1/',
	'http://creativecommons.org/ns#',
	'http://purl.org/dc/dcmitype/',
	// Affinity Designer (serif:id on groups) and Sketch (sketch:type)
	'http://www.serif.com/',
	'http://www.bohemiancoding.com/sketch/ns'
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
function cssIsPlain(css: string, editors = false): boolean {
	// an editor's own attributes (a file path with backslashes, "icon@2x.svg") are never CSS: only an address in them is still looked for
	if (!editors && (css.includes('\\') || css.includes('@') || FETCHING.test(css))) return false;

	for (const m of css.matchAll(/url\(/gi)) {
		if (!/^\s*["']?\s*#/.test(css.slice((m.index ?? 0) + 4))) return false;
	}

	return true;
}

/** One attribute value, decoded: an address is only ever `#...`, nothing is `data:`, CSS is plain. */
function valueIsPlain(name: string, value: string, editors: boolean): boolean {
	// a word boundary: "metadata: 5" is words, "data:", "Data :" and "a-data:" are not (an encoded one has been decoded by the parser already). A spelling split by a tab or newline (`da&#9;ta:`) is not caught here, which is harmless: every address position is already refused unless it is `#...`, so no data address can be used anywhere.
	if (/\bdata\s*:/i.test(value)) return false;

	if (name === 'href' && !value.trim().startsWith('#')) return false;

	return cssIsPlain(value, editors);
}

/** More than this, or nested deeper, is not checked: a plain sentence instead of a frozen page. */
const MAX_ELEMENTS = 50_000;
const MAX_DEPTH = 1_000;

const UNSAFE: PictureInfo = { animated: false, height: 0, type: 'svg', unsafe: true, width: 0 };
const COMPLEX: PictureInfo = { animated: false, height: 0, tooComplex: true, type: 'svg', width: 0 };

/**
 * What an SVG says, or null when the text is not an SVG at all (so the caller says "not a picture"). An SVG that is, but is not plain drawing, comes back
 * `unsafe`; its size is the root's width and height with their units (or the viewBox), and 0 x 0 when it says none.
 */
export function readSvg(text: string): PictureInfo | null {
	// the parser is the browser's own; without one (a test without a browser) nothing can be judged, so nothing is opened
	if (typeof DOMParser === 'undefined') return /<svg[\s/>]/i.test(text) ? UNSAFE : null;

	const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
	const root = doc.documentElement;

	const failed = doc.getElementsByTagName('parsererror')[0];

	if (failed) {
		if (!/<svg[\s/>]/i.test(text)) return null;

		// the parser's own limit on nesting is the same thing as ours, so it gets the same sentence
		return /depth|nest/i.test(failed.textContent ?? '') ? COMPLEX : UNSAFE;
	}

	if (!root || root.localName !== 'svg') return null;

	if (root.namespaceURI !== SVG_NS) return UNSAFE;

	// no processing instruction anywhere: an xml-stylesheet pulls CSS (and so fonts and pictures) in from a place no element check reads
	if (doc.createNodeIterator(doc, NodeFilter.SHOW_PROCESSING_INSTRUCTION).nextNode()) return UNSAFE;

	// one pass down the tree, in a loop (not a recursion), counting as it goes
	let count = 0;

	const stack: { depth: number; el: Element }[] = [{ depth: 1, el: root }];

	for (let top = stack.pop(); top; top = stack.pop()) {
		const { depth, el } = top;

		if (++count > MAX_ELEMENTS || depth > MAX_DEPTH) return COMPLEX;

		for (const child of el.children) stack.push({ depth: depth + 1, el: child });

		// another namespace is never drawn, but it can hold style (an xhtml style or link): only an editor's own is allowed, wherever it sits
		if (el.namespaceURI !== SVG_NS) {
			if (el.namespaceURI && EDITOR_NS.includes(el.namespaceURI)) continue;

			return UNSAFE;
		}

		if (!ELEMENTS.has(el.localName)) return UNSAFE;

		for (const attr of el.attributes) {
			if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) continue;

			// an event handler (onload, onmouseover, in any namespace or case) would run if the picture were ever opened on its own
			if (/^on/i.test(attr.localName)) return UNSAFE;

			if (!attributeAllowed(attr)) return UNSAFE;

			if (!valueIsPlain(attr.localName, attr.value, attr.namespaceURI !== null && EDITOR_NS.includes(attr.namespaceURI))) return UNSAFE;
		}

		if (el.localName === 'style') {
			// the browser builds the stylesheet from the element's OWN text and CDATA only; text inside a child element is not applied but could split a word the check reads (`ur<g>Q</g>l(`), so a child element is refused and only the direct pieces are joined
			if (el.children.length > 0) return UNSAFE;

			let css = '';

			for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) css += node.nodeValue ?? '';

			if (!cssIsPlain(css)) return UNSAFE;
		}
	}

	if (/(?:^|[;\s])(?:width|height)\s*:/i.test(root.getAttribute('style') ?? '')) return UNSAFE;

	const w = lengthPx(root.getAttribute('width'));
	const h = lengthPx(root.getAttribute('height'));

	if (w === null || h === null) return UNSAFE;

	const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
	const view = box.length === 4 && box.every(Number.isFinite);

	// what is shown is what was checked: the tree written out again as UTF-8, with no encoding declaration to disagree, without the DOCTYPE and the editors' metadata
	doc.doctype?.remove();

	for (const meta of [...doc.getElementsByTagName('metadata')]) if (meta.namespaceURI === SVG_NS) meta.remove();

	return { animated: false, clean: new XMLSerializer().serializeToString(doc).replace(/^\s*<\?xml[^>]*\?>\s*/, ''), height: h || (view ? Math.abs(box[3]) : 0), type: 'svg', width: w || (view ? Math.abs(box[2]) : 0) };
}
