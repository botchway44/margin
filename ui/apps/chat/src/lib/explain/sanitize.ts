// Rebuilds the model's page with a real HTML parser (parse5), never with patterns on text.
// This is the second line of defence: the sandbox and the policy in sandbox.ts are the first.
// Only relative imports and erasable TypeScript here, so Node tests and the eval load this very file.
import { type DefaultTreeAdapterMap, parse, serialize, serializeOuter } from 'parse5';

type ChildNode = DefaultTreeAdapterMap['childNode'];
type Element = DefaultTreeAdapterMap['element'];
type ParentNode = DefaultTreeAdapterMap['parentNode'];
type Template = DefaultTreeAdapterMap['template'];

// Elements that load something, navigate, or change the policy: removed with everything inside them.
const DROPPED = new Set([
	'meta', 'base', 'link', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal', 'noscript'
]);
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
	return css.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!data:image\/)(?!#)[^)]*\)/gi, 'url()');
}

function cleanAttrs(el: Element | Template): void {
	const tag = el.tagName.toLowerCase();

	el.attrs = el.attrs.filter((attr) => {
		const name = (attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase();

		if (REMOVED_ATTRS.has(name)) return false;

		if (ADDRESS.has(name)) return allowedAddress(name, tag, attr.value);

		if (name === 'attributename' && /href/i.test(attr.value)) return false;

		return true;
	});

	for (const attr of el.attrs) {
		if (attr.name.toLowerCase() === 'style') attr.value = cleanCss(attr.value);
	}
}

function cleanChildren(parent: ParentNode): void {
	const out: ChildNode[] = [];

	for (const child of childrenOf(parent)) {
		if (child.nodeName === '#comment') continue;

		if (!isElement(child)) {
			out.push(child);

			continue;
		}

		const tag = child.tagName.toLowerCase();

		if (DROPPED.has(tag)) continue;

		if (tag === 'script' && child.attrs.some((a) => a.name.toLowerCase() === 'src')) continue;

		cleanChildren(child);

		if (isTemplate(child)) cleanChildren(child.content);

		if (tag === 'form') {
			// the controls stay, the form (and so any way to submit it) goes
			for (const inner of childrenOf(child)) {
				inner.parentNode = parent;
				out.push(inner);
			}

			continue;
		}

		cleanAttrs(child);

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
export function sanitizeParts(source: string): CleanParts {
	const doc = parse(source);
	const html = findChild(doc, 'html');

	if (!html) return { body: '', head: '' };

	const head = findChild(html, 'head');
	const body = findChild(html, 'body');

	if (head) cleanChildren(head);

	if (body) cleanChildren(body);

	// from the head only styles and inline scripts are kept (the parser already dropped the rest)
	const keep = head ? childrenOf(head).filter((c) => isElement(c) && (c.tagName === 'style' || c.tagName === 'script')) : [];

	return {
		body: body ? serialize(body) : '',
		head: keep.map((c) => serializeOuter(c)).join('\n')
	};
}
