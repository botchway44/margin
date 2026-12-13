// Rebuilds the model's page with a real HTML parser (parse5), never with patterns on text.
// This is the second line of defence: the sandbox and the policy in sandbox.ts are the first.
// Only relative imports and erasable TypeScript here, so Node tests and the eval load this very file.
import { type DefaultTreeAdapterMap, parse, serialize, serializeOuter } from 'parse5';

type ChildNode = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];
type ParentNode = DefaultTreeAdapterMap['parentNode'];
type Template = DefaultTreeAdapterMap['template'];

// The ONLY elements a page may use (compared in lower case). Anything else is dropped with what is inside it:
// that covers every element that loads or navigates (meta, base, link, iframe, frame, object, embed, applet, portal,
// fencedframe, webview, noscript, video, audio, source, track, map, area) and anything unknown or new.
const ALLOWED = new Set(
	(
		'a abbr address article aside b bdi bdo blockquote br button canvas caption center cite code col colgroup data datalist dd del details dfn div dl dt em fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark menu meter nav nobr ol optgroup option output p picture pre progress q rp rt ruby s samp script section select small span strike strong style sub summary sup table tbody td template textarea tfoot th thead time tr tt u ul var wbr ' +
		'svg g path circle ellipse line polyline polygon rect text tspan textpath defs use symbol marker clippath mask pattern lineargradient radialgradient stop filter fegaussianblur feoffset feblend fecolormatrix feflood fecomposite femerge femergenode fedropshadow desc title image animate animatetransform animatemotion set mpath switch view'
	).split(' ')
);
// Attributes that carry an address.
const ADDRESS = new Set([
	'src', 'srcset', 'href', 'xlink:href', 'action', 'formaction', 'poster', 'data', 'background', 'ping', 'longdesc', 'cite', 'manifest', 'codebase'
]);
// Never useful in a page that stays in its box.
const REMOVED_ATTRS = new Set(['target', 'srcdoc', 'http-equiv']);

/** One inline handler (`onclick="..."`) found on an element, for a caller that turns it into a script the page's policy allows. */
export interface InlineHandler {
	/** The text of the handler. */
	code: string;
	/** The `data-pv-h` number given to the element. */
	element: number;
	/** The event name without "on", lower case letters only. */
	event: string;
}

/** What the cleaning took out, for a caller that tells the person. Filled in while cleaning. */
export interface CleanReport {
	/** True when something that would load from the internet was removed (a script, style sheet, image, font, frame or media address). */
	blocked: boolean;
	/** Set (an empty array) to keep inline handlers as data and mark their elements with `data-pv-h`; left out, handlers are simply dropped. */
	handlers?: InlineHandler[];
	/** Elements numbered so far. */
	marked: number;
}

export interface CleanParts {
	/** The attributes of the model's body that are safe (class, style, id, the handler marker), ready to put in a `<body ...>` tag. */
	bodyAttrs: string;
	/** `style` and inline `script` elements from the model's head, serialized. */
	head: string;
	/** The model's body, serialized. */
	body: string;
}

// Elements that load something from an address: dropping one of these means a page that wanted the internet.
const LOADERS = new Set(['link', 'iframe', 'frame', 'embed', 'object', 'video', 'audio', 'source', 'track', 'applet', 'portal', 'fencedframe']);

function isElement(node: ChildNode): node is Element | Template {
	return 'tagName' in node;
}

function isTemplate(node: Element | Template): node is Template {
	return 'content' in node;
}

function childrenOf(node: ParentNode): ChildNode[] {
	return [...node.childNodes];
}

// A value that may stay on an address attribute: a data image, or a #fragment inside the page.
function allowedAddress(name: string, tag: string, value: string, report?: CleanReport): boolean {
	const v = value.trim();

	// an address that would load from the internet (a link a person clicks, or a form target, loads nothing)
	if (report && /^(https?:)?\/\//i.test(v) && tag !== 'a' && !['action', 'cite', 'formaction', 'longdesc', 'ping'].includes(name)) report.blocked = true;

	if (v.startsWith('#')) return name === 'href' || name === 'xlink:href';

	return /^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(v) && (name === 'src' || name === 'href' || name === 'xlink:href') && (tag === 'img' || tag === 'image');
}

function cleanCssOnce(css: string): string {
	return css
		.replace(/@import[^;]*;?/gi, '')
		.replace(/(?:-webkit-)?(?:image-set|cross-fade|element|paint)\([^)]*\)/gi, 'none').replace(/url\(\s*(['"]?)(?!data:image\/)(?!#)[^)]*\)/gi, 'url()');
}

function cleanCss(css: string, report?: CleanReport): string {
	// Cleaning can JOIN what was split (`</@import;style>` becomes `</style>`): clean until nothing changes, then write every `<` as the CSS escape
	// `\3c ` so no text of a style can ever close the style element (or open a comment) when the page is written out.
	let cleaned = css;

	for (let pass = 0; pass < 10; pass++) {
		const next = cleanCssOnce(cleaned);

		if (next === cleaned) break;

		cleaned = next;
	}

	if (report && cleaned !== css) report.blocked = true;

	return cleaned.replaceAll('<', '\\3c ');
}

function cleanAttrs(el: Element | Template, nonce: string, report?: CleanReport): void {
	const tag = el.tagName.toLowerCase();

	let marker = -1;

	el.attrs = el.attrs.filter((attr) => {
		const name = (attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase();

		// inline handlers (onclick=...) cannot run under the page's policy (no 'unsafe-inline'): drop them; a script uses addEventListener
		if (name.startsWith('on') && report?.handlers && /^on[a-z]{1,30}$/.test(name)) {
			if (marker < 0) marker = report.marked++;

			report.handlers.push({ code: attr.value, element: marker, event: name.slice(2) });

			return false;
		}

		if (REMOVED_ATTRS.has(name) || name.startsWith('on') || name === 'nonce' || name === 'data-pv-h') return false;

		if (ADDRESS.has(name)) return allowedAddress(name, tag, attr.value, report);

		if (name === 'attributename' && /href/i.test(attr.value)) return false;

		return true;
	});

	if (marker >= 0) el.attrs.push({ name: 'data-pv-h', value: String(marker) });

	// only the page's own scripts carry its nonce (a script the model wrote is the model's page)
	if (tag === 'script' && nonce) el.attrs.push({ name: 'nonce', value: nonce });

	for (const attr of el.attrs) {
		if (attr.name.toLowerCase() === 'style') attr.value = cleanCss(attr.value, report);
	}
}

function cleanChildren(parent: ParentNode, nonce: string, report?: CleanReport): void {
	const out: ChildNode[] = [];

	for (const child of childrenOf(parent)) {
		if (child.nodeName === '#comment') continue;

		if (!isElement(child)) {
			out.push(child);

			continue;
		}

		const tag = child.tagName.toLowerCase();

		if (!ALLOWED.has(tag)) {
			if (report && LOADERS.has(tag)) report.blocked = true;

			continue;
		}

		if (tag === 'script' && child.attrs.some((a) => a.name.toLowerCase() === 'src')) {
			if (report) report.blocked = true;

			continue;
		}

		cleanChildren(child, nonce, report);

		if (isTemplate(child)) cleanChildren(child.content, nonce, report);

		if (tag === 'form') {
			// the controls stay, the form (and so any way to submit it) goes
			for (const inner of childrenOf(child)) {
				inner.parentNode = parent;
				out.push(inner);
			}

			continue;
		}

		cleanAttrs(child, nonce, report);

		if (tag === 'style') {
			for (const text of childrenOf(child)) {
				if ('value' in text) text.value = cleanCss(text.value, report);
			}
		}

		out.push(child);
	}

	parent.childNodes = out;
}

function findChild(parent: ParentNode, tag: string): Element | undefined {
	return childrenOf(parent).find((c): c is Element => isElement(c) && !isTemplate(c) && c.tagName === tag);
}

/** The model's page as clean head parts and clean body markup. */
export function sanitizeParts(source: string, nonce = '', report?: CleanReport): CleanParts {
	const doc = parse(source);
	const html = findChild(doc, 'html');

	if (!html) return { body: '', bodyAttrs: '', head: '' };

	const head = findChild(html, 'head');
	const body = findChild(html, 'body');

	if (head) cleanChildren(head, nonce, report);

	if (body) {
		cleanChildren(body, nonce, report);
		cleanAttrs(body, '', report);
	}

	// from the head only styles and inline scripts are kept (the parser already dropped the rest)
	const keep = head ? childrenOf(head).filter((c) => isElement(c) && (c.tagName === 'style' || c.tagName === 'script')) : [];

	return {
		body: body ? serialize(body) : '',
		bodyAttrs: body ? body.attrs.map((a) => `${a.name}="${a.value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}"`).join(' ') : '',
		head: keep.map((c) => serializeOuter(c)).join('\n')
	};
}
