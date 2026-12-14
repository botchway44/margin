// Select and ask, S2: an SVG is PARSED by the browser's own XML parser and then judged on the parsed tree (an allow-list of drawing elements, the decoded value of
// every attribute). Every way found to hide a picture from a search of the raw text (an entity, a prefix, CDATA, a comment split, a CSS escape, an animation) has a
// case here; each was DRAWN by Chromium before it was refused. The ordinary SVGs a person actually has still open. Real Chromium: it is the parser that matters.
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { checkPicture, PICTURE_REFUSAL_TEXT, readPictureInfo } from '#lib/utils/picture/image-header.ts';
import { describe, expect, it } from 'vitest';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
const SVGNS = 'http://www.w3.org/2000/svg';
const text = (s: string) => new TextEncoder().encode(s);
const check = (s: string, size = 400) => checkPicture(text(s), size);
const unsafe = { ok: false, reason: 'unsafe-svg' };
const wrap = (inner: string) => `<svg ${NS} ${XLINK} width="10" height="10">${inner}</svg>`;
// a tiny red square as a data address, written as a person (or an attacker) might hide it
const DATA = 'data:image/png;base64,iVBORw0KGgo=';
const ENT = '&#100;&#97;&#116;&#97;&#58;image/png;base64,iVBORw0KGgo=';

describe('what a browser reads is judged, not the raw text', () => {
	it.each([
		['a prefixed foreignObject holding an html img whose src is written with character codes', wrap(`<x:foreignObject xmlns:x="${SVGNS}"><img xmlns="http://www.w3.org/1999/xhtml" src="${ENT}"/></x:foreignObject>`)],
		['an html element with a style that writes url( and data: with character codes', wrap(`<foreignObject><div xmlns="http://www.w3.org/1999/xhtml" style="background:u&#114;l(${ENT})"/></foreignObject>`)],
		['the same style on an SVG element', wrap(`<rect width="5" height="5" style="background:u&#114;l(${ENT})"/>`)],
		['an animation that sets href to a data address (to= is a value too)', wrap(`<s:image xmlns:s="${SVGNS}"><s:set attributeName="href" to="${ENT}"/></s:image>`)],
		['a bare set element', wrap('<rect id="r"/><set attributeName="fill" to="red"/>')],
		['an animate element', wrap('<rect id="r"><animate attributeName="x" from="0" to="5" dur="1s"/></rect>')],
		['a fill whose url( and data: are written with character codes and &quot;', wrap('<rect style="fill:u&#114;l(&quot;&#100;ata:image/svg+xml,x#g&quot;)"/>')],
		['a style element with url( and data: split across CDATA sections', wrap('<style>.m{fill:ur<![CDATA[l("da]]><![CDATA[ta:image/svg+xml;base64,AAAA#p")}]]></style>')],
		['a style element with url( split by a comment', wrap('<style>.m{fill:ur<!---->l("https://x.test/a.svg#p")}</style>')],
		['a CSS escape of url( and data:', wrap('<rect style="fill:u\\72l(d\\61ta\\3a image/svg+xml,x#g)"/>')],
		['an @import in a style element', wrap('<style>@import "https://x.test/a.css";</style>')],
		['image-set()', wrap('<rect style="background:image-set(&quot;a.png&quot; 1x)"/>')],
		['-webkit-image-set()', wrap('<rect style="background:-webkit-image-set(&quot;a.png&quot; 1x)"/>')],
		['an image element with a data address', wrap(`<image href="${DATA}"/>`)],
		['an image element with a data address of a kind the old list missed', wrap('<image href="data:image/bmp;base64,AAAA"/>')],
		['a feImage', wrap('<filter id="f"><feImage href="https://x.test/a.png"/></filter>')],
		['a script', wrap('<script>alert(1)</script>')],
		['a foreignObject', wrap('<foreignObject><p xmlns="http://www.w3.org/1999/xhtml">x</p></foreignObject>')],
		['an href to another file', wrap('<use href="other.svg#a"/>')],
		['an a element to the web', wrap('<a href="https://x.test/"><rect width="5" height="5"/></a>')],
		['an url( to another file', wrap('<rect style="fill:url(https://x.test/x.svg#a)"/>')],
		['a data: in any attribute at all', wrap(`<rect data-x="${DATA}"/>`)],
		['an element of another namespace outside metadata', wrap('<q:thing xmlns:q="urn:q"/>')],
		['an xml parse error', `<svg ${NS} width="10" height="10"><rect></svg>`],
		['a root that is not in the SVG namespace', '<svg width="10" height="10"><rect/></svg>']
	])('refuses %s', (_name, svg) => {
		expect(check(svg)).toEqual(unsafe);
	});

	it('has a plain sentence', () => {
		expect(PICTURE_REFUSAL_TEXT['unsafe-svg']).toMatch(/SVG/);
	});
});

describe('the SVGs people really have still open', () => {
	const ok = (svg: string) => expect(check(svg)).toMatchObject({ ok: true });

	it('gradients, patterns and references inside the file', () => {
		ok(`<svg ${NS} ${XLINK} width="200" height="100"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient><pattern id="p" width="2" height="2"/></defs><rect fill="url(#g)" stroke="url('#p')" width="200" height="100"/><use xlink:href="#s"/><use href="#a&amp;b"/></svg>`);
		ok(wrap('<style>.a{fill:url(#g);stroke:url("#g")} text{font-family:sans-serif}</style><text>data: 5 and url(x)</text>'));
	});

	it('an Inkscape file: mm sizes, sodipodi and inkscape elements, RDF metadata', () => {
		const svg = `<svg ${NS} xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" width="210mm" height="297mm" viewBox="0 0 210 297"><sodipodi:namedview pagecolor="#ffffff" inkscape:zoom="0.5"/><metadata><rdf:RDF><dc:format>image/svg+xml</dc:format></rdf:RDF></metadata><g inkscape:label="Layer 1"><path d="M0 0h10v10z"/></g></svg>`;

		expect(check(svg)).toMatchObject({ info: { height: 1123, width: 794 }, ok: true });
	});

	it('an Illustrator DOCTYPE with entities', () => {
		ok(`<?xml version="1.0" encoding="utf-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]><svg xmlns="&ns_svg;" width="40" height="40"><path d="M0 0h10v10z"/></svg>`);
	});

	it('a root style that is not a size, an & in text, width auto with a viewBox', () => {
		ok(`<svg ${NS} width="40" height="40" style="max-width:100%;background:#fff"><text>a &amp; b</text></svg>`);
		expect(check(`<svg ${NS} width="auto" height="auto" viewBox="0 0 300 150"/>`)).toMatchObject({ info: { height: 150, width: 300 }, ok: true });
	});

	it('an SVG that says no size is 0 x 0 and passes', () => {
		expect(check(`<svg ${NS}/>`)).toMatchObject({ info: { height: 0, type: 'svg', width: 0 }, ok: true });
		expect(readPictureInfo(text(`  <?xml version="1.0"?>\n<svg ${NS}/>`))).toMatchObject({ type: 'svg', width: 0 });
	});

	it('what is not an SVG is not a picture, and an SVG over its own byte cap is too big', () => {
		expect(check('<html xmlns="http://www.w3.org/1999/xhtml"><body>not a picture</body></html>')).toEqual({ ok: false, reason: 'unreadable' });
		expect(check('just some words')).toEqual({ ok: false, reason: 'unreadable' });
		expect(check(`<svg ${NS}/>`, ASK_PICTURE.MAX_SVG_BYTES + 1)).toEqual({ ok: false, reason: 'too-big' });
	});
});

describe('the size an SVG says is read from the parsed root', () => {
	const big = { ok: false, reason: 'too-many-pixels' };

	it('the root is the first real <svg>: one inside a comment, a CDATA block or a processing instruction is not it', () => {
		expect(check(`<!-- <svg width="10" height="10"> --><svg ${NS} width="100000" height="100000"/>`)).toEqual(big);
		expect(check(`<?x <svg width="10" height="10"> ?><svg ${NS} width="100000" height="100000"/>`)).toEqual(big);
		expect(check(`<!DOCTYPE svg [ <!-- x --> ]><svg ${NS} width="100000" height="100000"/>`)).toEqual(big);
	});

	it('a ">" inside an attribute value does not end the root tag early', () => {
		expect(check(`<svg viewBox="0 0 10 10" data-x=">" ${NS} width="100000" height="100000"/>`)).toEqual(big);
	});

	it('units are counted: mm, in, pt, exponents; a % follows the viewBox; a stranger is refused', () => {
		expect(check(`<svg ${NS} width="9000mm" height="9000mm"/>`)).toEqual(big);
		expect(check(`<svg ${NS} width="1e5" height="1e5"/>`)).toEqual(big);
		expect(check(`<svg ${NS} width="9000pt" height="9000pt"/>`)).toEqual(big);
		expect(check(`<svg ${NS} width="900in" height="900in"/>`)).toEqual(big);
		expect(check(`<svg ${NS} width="100%" height="100%" viewBox="0 0 90000 90000"/>`)).toEqual(big);
		expect(check(`<svg ${NS} width="10 parsecs" height="10"/>`)).toEqual(unsafe);
		expect(check(`<svg ${NS} width="1200px" height="800px"/>`)).toMatchObject({ ok: true });
		expect(check(`<svg ${NS} width="20mm" height="10mm"/>`)).toMatchObject({ info: { height: 38, width: 76 }, ok: true });
	});

	it('a size set by the root style is not trusted', () => {
		expect(check(`<svg ${NS} width="10" height="10" style="width:100000px;height:100000px"/>`)).toEqual(unsafe);
	});
});
