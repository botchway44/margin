// Select and ask, S2: an SVG is PARSED by the browser's own XML parser and then judged on the parsed tree (an allow-list of drawing elements, the decoded value of
// every attribute). Every way found to hide a picture from a search of the raw text (an entity, a prefix, CDATA, a comment split, a CSS escape, an animation) has a
// case here; each was DRAWN by Chromium before it was refused. The ordinary SVGs a person actually has still open. Real Chromium: it is the parser that matters.
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { checkPicture, PICTURE_REFUSAL_TEXT, readPictureInfo } from '#lib/utils/picture/image-header.ts';
import { loadPicture } from '#lib/utils/picture/load.ts';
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

describe('attribute NAMES are an allow-list (C-355)', () => {
	it.each([
		['a name nobody defined', wrap('<rect width="5" height="5" fooBar="x"/>')],
		['a name the browser might give a meaning later', wrap('<rect width="5" height="5" formaction="x"/>')],
		['xml:base, which would move every relative address', `<svg ${NS} width="10" height="10" xml:base="https://x.test/"/>`],
		['a namespaced attribute from a namespace that is not an editor\'s', `<svg ${NS} xmlns:q="urn:q" width="10" height="10"><rect width="5" height="5" q:fill="red"/></svg>`],
		['an attribute with an editor-looking prefix on a namespace that is not the editor\'s', `<svg ${NS} xmlns:inkscape="urn:fake" width="10" height="10"><rect width="5" height="5" inkscape:zoom="1"/></svg>`],
		['an attribute that only looks like data-', wrap('<rect width="5" height="5" data="x"/>')],
		['a srcset', wrap('<rect width="5" height="5" srcset="x"/>')]
	])('refuses %s', (_name, svg) => {
		expect(check(svg)).toEqual(unsafe);
	});

	it('the usual attributes of a drawing, an Illustrator export and an Inkscape file still open', () => {
		const ok = (svg: string) => expect(check(svg)).toMatchObject({ ok: true });

		ok(`<svg ${NS} ${XLINK} version="1.1" id="Layer_1" x="0px" y="0px" viewBox="0 0 20 20" style="enable-background:new 0 0 20 20;" xml:space="preserve" width="20" height="20" preserveAspectRatio="xMidYMid meet"><g id="a" data-name="Group 1" aria-label="x" role="img"><rect x="1" y="1" width="5" height="5" rx="1" fill="#f00" fill-opacity="0.5" stroke="#000" stroke-width="1" stroke-dasharray="1 2" opacity="0.5" clip-path="url(#c)" filter="url(#f)" mix-blend-mode="multiply"/><text x="1" y="9" font-family="Arial" font-size="4" font-weight="bold" text-anchor="start" xml:space="preserve">hi</text><use xlink:href="#a" href="#a" transform="rotate(5)"/></g><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" gradientTransform="scale(2)" x1="0" x2="1" spreadMethod="pad"><stop offset="0" stop-color="#fff" stop-opacity="1"/></linearGradient><clipPath id="c" clipPathUnits="userSpaceOnUse"><rect width="1" height="1"/></clipPath><filter id="f" x="0" width="1"><feGaussianBlur in="SourceGraphic" stdDeviation="2" result="b"/><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/></filter></defs></svg>`);
		ok(`<svg ${NS} xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="20" height="20" inkscape:version="1.2" sodipodi:docname="a.svg"><g inkscape:groupmode="layer" inkscape:label="L"><path d="M0 0h10v10z" sodipodi:nodetypes="ccc"/></g></svg>`);
	});
});

describe('more editors still open (review of #751)', () => {
	const ok = (svg: string) => expect(check(svg)).toMatchObject({ ok: true });

	it('Affinity Designer (serif:id on groups), Sketch (sketch:type) and mask-type="alpha"', () => {
		ok(`<svg ${NS} xmlns:serif="http://www.serif.com/" width="20" height="20"><g serif:id="Layer 1"><rect width="5" height="5"/></g></svg>`);
		ok(`<svg ${NS} xmlns:sketch="http://www.bohemiancoding.com/sketch/ns" width="20" height="20"><g sketch:type="MSPage"><rect width="5" height="5"/></g></svg>`);
		ok(wrap('<mask id="m" mask-type="alpha"><rect width="5" height="5"/></mask>'));
	});

	it('a made-up namespace is still refused, and a serif: handler still is', () => {
		expect(check(`<svg ${NS} xmlns:q="http://example.test/q" width="10" height="10"><g q:id="a"/></svg>`)).toEqual(unsafe);
		expect(check(`<svg ${NS} xmlns:serif="http://www.serif.com/" width="10" height="10"><g serif:onload="x"/></svg>`)).toEqual(unsafe);
	});

	it('a huge viewBox with no width is refused by the pixel cap downstream (confirmed)', () => {
		const out = check(`<svg ${NS} viewBox="0 0 1e30 1e30"/>`);

		// the size checks downstream (checkPicture) refuse it with the pixel sentence
		expect(out).toEqual({ ok: false, reason: 'too-many-pixels' });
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
		// a processing instruction is refused outright (see below), so this one is not a size lie but a refusal
		expect(check(`<?x <svg width="10" height="10"> ?><svg ${NS} width="100000" height="100000"/>`)).toEqual(unsafe);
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

describe('style from places the element check never read', () => {
	const CSS = encodeURIComponent('@font-face{font-family:W;src:url(data:font/ttf;base64,AAAA)} text{font-family:W}');

	it.each([
		['an xml-stylesheet processing instruction before the root', `<?xml-stylesheet type="text/css" href="data:text/css,${CSS}"?><svg ${NS} width="10" height="10"/>`],
		['any other processing instruction', `<svg ${NS} width="10" height="10"><?foo bar?></svg>`],
		['an xhtml style element inside metadata', `<svg ${NS} width="10" height="10"><metadata><h:style xmlns:h="http://www.w3.org/1999/xhtml">@font-face{src:url(data:font/ttf;base64,AAAA)}</h:style></metadata></svg>`],
		['an xhtml link inside metadata', `<svg ${NS} width="10" height="10"><metadata><h:link xmlns:h="http://www.w3.org/1999/xhtml" rel="stylesheet" href="data:text/css,${CSS}"/></metadata></svg>`],
		['an element of an unknown namespace inside metadata', `<svg ${NS} width="10" height="10"><metadata><q:x xmlns:q="urn:q"/></metadata></svg>`]
	])('refuses %s', (_name, svg) => {
		expect(check(svg)).toEqual(unsafe);
	});

	it('an Inkscape file with a Windows path and an @ in its own attributes still opens', () => {
		const svg = `<svg ${NS} xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="40" height="40" sodipodi:docname="icon@2x.svg" inkscape:export-filename="C:\\art\\icon.png"><path d="M0 0h10v10z"/></svg>`;

		expect(check(svg)).toMatchObject({ ok: true });
	});
});

describe('a huge or deeply nested SVG does not freeze the page', () => {
	const nested = (depth: number, pad = '') => `<svg ${NS} width="10" height="10">${`<g ${pad}>`.repeat(depth)}${'</g>'.repeat(depth)}</svg>`;

	it('nesting over the cap is refused with its own sentence, quickly', () => {
		const started = performance.now();
		const verdict = check(nested(3000));

		expect(verdict).toEqual({ ok: false, reason: 'too-complex' });
		expect(performance.now() - started).toBeLessThan(1000);
		expect(PICTURE_REFUSAL_TEXT['too-complex']).toMatch(/SVG/);
	});

	it('more than 50,000 elements is refused', () => {
		expect(check(`<svg ${NS} width="10" height="10">${'<rect/>'.repeat(50_001)}</svg>`, 400_000)).toEqual({ ok: false, reason: 'too-complex' });
	});

	it('a 2 MB file nested 900 deep is judged in well under a second', () => {
		const svg = nested(900, `data-pad="${'x'.repeat(2000)}"`);
		const started = performance.now();
		const verdict = checkPicture(text(svg), svg.length);

		expect(svg.length).toBeGreaterThan(1_700_000);
		expect(verdict).toMatchObject({ ok: true });
		expect(performance.now() - started).toBeLessThan(1000);
	});
});

describe('the picture shown is the tree that was checked', () => {
	it('an SVG that declares Shift_JIS and holds a stray 0x81 byte is shown as the text that was checked (UTF-8, the declaration gone), never re-read by the browser', async () => {
		const head = new TextEncoder().encode(`<?xml version="1.0" encoding="Shift_JIS"?><svg ${NS} width="20" height="10"><text>`);
		const tail = new TextEncoder().encode('</text><metadata><x:y xmlns:x="http://purl.org/dc/elements/1.1/">m</x:y></metadata></svg>');
		const bytes = Uint8Array.from([...head, 0x81, ...tail]);
		const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml; charset=Shift_JIS' }));
		const loaded = await loadPicture(url);

		expect(loaded.ok).toBe(true);

		if (!loaded.ok) return;

		const shown = await (await fetch(loaded.picture.url)).blob();
		const body = await shown.text();

		expect(shown.type).toBe('image/svg+xml;charset=utf-8');
		expect(body).not.toContain('Shift_JIS');
		expect(body).toContain('\uFFFD');
		expect(body).not.toContain('metadata');
		URL.revokeObjectURL(url);
		URL.revokeObjectURL(loaded.picture.url);
	});
});

describe('a style element is read the way the browser builds its stylesheet (its own text only)', () => {
	const BLUE = encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg'><filter id='f'><feFlood flood-color='blue'/></filter></svg>");
	const style = (css: string) => `<svg ${NS} width="10" height="10"><style>${css}</style><rect width="5" height="5"/></svg>`;

	it.each([
		['a banned word split by an element inside a style (filter)', style(`rect{filter:ur<g>Q</g>l("data:image/svg+xml,${BLUE}#f")}`)],
		['a banned word split by an element inside a style (mask-image)', style('rect{mask-image:ur<g>Q</g>l(data:image/svg+xml,x)}')],
		['image-set split by an element inside a style', style('rect{background:image-se<g>Q</g>t("data:image/png;base64,AAAA" 1x)}')],
		['any element at all inside a style', style('rect{fill:red}<g/>')]
	])('refuses %s', (_name, svg) => {
		expect(check(svg)).toEqual(unsafe);
	});

	it('a style made of several text and CDATA pieces is still read whole (and a plain one opens)', () => {
		expect(check(style('rect{fill:red}<![CDATA[ g{stroke:blue} ]]>'))).toMatchObject({ ok: true });
		expect(check(style('rect{fill:ur<![CDATA[l(data:image/png;base64,AAAA)]]>}'))).toEqual(unsafe);
	});

	it('data: is caught in every spelling, but not inside an ordinary word', () => {
		for (const v of ['data:x', 'Data :x', 'DATA:x', ' data:x', 'x data:x', 'a-data:x']) expect(check(`<svg ${NS} width="10" height="10"><rect data-x="${v}"/></svg>`)).toEqual(unsafe);

		for (const v of ['metadata: 5', 'xdata: 1', 'database: yes']) expect(check(`<svg ${NS} width="10" height="10"><rect data-x="${v}"/></svg>`)).toMatchObject({ ok: true });
	});

	it('nesting so deep that the parser itself gives up says "too complicated"', () => {
		const deep = `<svg ${NS} width="10" height="10">${'<g>'.repeat(9000)}${'</g>'.repeat(9000)}</svg>`;

		expect(check(deep, 100_000)).toEqual({ ok: false, reason: 'too-complex' });
	});
});

describe('an event handler attribute never rides along (the picture is a same-origin blob: if it is opened on its own, a handler would run)', () => {
	it.each([
		['onload on the root', `<svg ${NS} width="20" height="20" onload="document.title=location.origin"/>`],
		['onmouseover on a rect', `<svg ${NS} width="20" height="20"><rect width="20" height="20" onmouseover="alert(1)"/></svg>`],
		['ONLOAD in capitals', `<svg ${NS} width="20" height="20" ONLOAD="alert(1)"/>`],
		['a namespaced x:onload', `<svg ${NS} xmlns:x="urn:x" width="20" height="20" x:onload="alert(1)"/>`],
		['onclick on a group', `<svg ${NS} width="20" height="20"><g onclick="alert(1)"/></svg>`],
		['onfocusin', `<svg ${NS} width="20" height="20"><a href="#x" onfocusin="alert(1)"/></svg>`]
	])('refuses %s', (_name, svg) => {
		expect(check(svg)).toEqual(unsafe);
	});

	it('an ordinary SVG with normal attributes (including names that only contain "on") still opens', () => {
		expect(check(`<svg ${NS} width="20" height="20" viewBox="0 0 20 20"><g id="a" class="b" transform="translate(1 1)"><rect x="1" y="1" width="5" height="5" fill="#f00" stroke-width="1" opacity="0.5"/><text x="1" y="9" font-size="4" text-anchor="start" direction="ltr">hi</text><path d="M0 0h5" stroke-linecap="round"/></g></svg>`)).toMatchObject({ ok: true });
	});

	it('the re-written picture holds no handler either', async () => {
		const loaded = await loadPicture(`data:image/svg+xml;base64,${btoa(`<svg ${NS} width="20" height="20"><rect width="20" height="20" fill="#f00"/></svg>`)}`);

		expect(loaded.ok).toBe(true);

		if (loaded.ok) {
			expect(await (await fetch(loaded.picture.url)).text()).not.toMatch(/\son[a-z]+=/i);
			URL.revokeObjectURL(loaded.picture.url);
		}
	});
});
