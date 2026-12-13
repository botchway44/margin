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

export interface CleanParts {
	/** `style` and inline `script` elements from the model's head, serialized. */
	head: string;
	/** The model's body, serialized. */
	body: string;
}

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
function allowedAddress(name: string, tag: string, value: string): boolean {
	const v = value.trim();

	if (v.startsWith('#')) return name === 'href' || name === 'xlink:href';

	return /^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i.test(v) && (name === 'src' || name === 'href' || name === 'xlink:href') && (tag === 'img' || tag === 'image');
}

function cleanCss(css: string): string {
	return css
		.replace(/@import[^;]*;?/gi, '')
		.replace(/(?:-webkit-)?(?:image-set|cross-fade|element|paint)\([^)]*\)/gi, 'none').replace(/url\(\s*(['"]?)(?!data:image\/)(?!#)[^)]*\)/gi, 'url()');
}

function cleanAttrs(el: Element | Template, nonce: string): void {
	const tag = el.tagName.toLowerCase();

	el.attrs = el.attrs.filter((attr) => {
		const name = (attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase();

		// inline handlers (onclick=...) cannot run under the page's policy (no 'unsafe-inline'): drop them; a script uses addEventListener
		if (REMOVED_ATTRS.has(name) || name.startsWith('on') || name === 'nonce') return false;

		if (ADDRESS.has(name)) return allowedAddress(name, tag, attr.value);

		if (name === 'attributename' && /href/i.test(attr.value)) return false;

		return true;
	});

	// only the page's own scripts carry its nonce (a script the model wrote is the model's page)
	if (tag === 'script' && nonce) el.attrs.push({ name: 'nonce', value: nonce });

	for (const attr of el.attrs) {
		if (attr.name.toLowerCase() === 'style') attr.value = cleanCss(attr.value);
	}
}

function cleanChildren(parent: ParentNode, nonce: string): void {
	const out: ChildNode[] = [];

	for (const child of childrenOf(parent)) {
		if (child.nodeName === '#comment') continue;

		if (!isElement(child)) {
			out.push(child);

			continue;
		}

		const tag = child.tagName.toLowerCase();

		if (!ALLOWED.has(tag)) continue;

		if (tag === 'script' && child.attrs.some((a) => a.name.toLowerCase() === 'src')) continue;

		cleanChildren(child, nonce);

		if (isTemplate(child)) cleanChildren(child.content, nonce);

		if (tag === 'form') {
			// the controls stay, the form (and so any way to submit it) goes
			for (const inner of childrenOf(child)) {
				inner.parentNode = parent;
				out.push(inner);
			}

			continue;
		}

		cleanAttrs(child, nonce);

		if (tag === 'style') {
			for (const text of childrenOf(child)) {
				if ('value' in text) text.value = cleanCss(text.value);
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
export function sanitizeParts(source: string, nonce = ''): CleanParts {
	const doc = parse(source);
	const html = findChild(doc, 'html');

	if (!html) return { body: '', head: '' };

	const head = findChild(html, 'head');
	const body = findChild(html, 'body');

	if (head) cleanChildren(head, nonce);

	if (body) cleanChildren(body, nonce);

	// from the head only styles and inline scripts are kept (the parser already dropped the rest)
	const keep = head ? childrenOf(head).filter((c) => isElement(c) && (c.tagName === 'style' || c.tagName === 'script')) : [];

	return {
		body: body ? serialize(body) : '',
		head: keep.map((c) => serializeOuter(c)).join('\n')
	};
}
