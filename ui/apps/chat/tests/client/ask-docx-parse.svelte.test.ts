// Reading a Word file's words (docs/plans/select-and-ask.md 3.7, S5): what is kept (text, headings, list items, table cells, link addresses as text) and what is
// never read or drawn (pictures, embedded objects, text boxes, deleted text, fields, macros), and the files it refuses. Real browser: it uses the browser's own XML parser.
import { docx, letter, link, p, rels } from './components/docx-fixture';
import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
import { parseDocx } from '#lib/utils/docx/parse.ts';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

const parsed = (bytes: Uint8Array) => {
	const result = parseDocx(bytes);

	if (!result.ok) throw new Error(`refused: ${result.reason}`);

	return result.doc;
};
const paras = (bytes: Uint8Array) => parsed(bytes).paragraphs.map((x) => x.text);

describe('the words of a letter', () => {
	it('are its paragraphs in order, counted from 1, with headings and their levels', () => {
		const doc = parsed(letter());

		expect(doc.paragraphs.map((x) => [x.n, x.text, x.level ?? 0])).toEqual([
			[1, 'Plan', 1],
			[2, 'This is the introduction.', 0],
			[3, 'Budget', 2],
			[4, 'Rent: 1,240.00', 0],
			[5, 'Utilities: 310.50', 0],
			[6, 'Later', 2],
			[7, 'The end.', 0]
		]);
		expect(doc.cut).toBe(false);
	});

	it('skip empty paragraphs and do not count them', () => {
		expect(paras(docx(p('one') + '<w:p/>' + p('   ') + p('two')))).toEqual(['one', 'two']);
		expect(parsed(docx(p('one') + '<w:p/>' + p('two'))).paragraphs.map((x) => x.n)).toEqual([1, 2]);
	});

	it('join the runs of a paragraph, take tabs and line breaks as spaces and fold spacing', () => {
		const body =
			'<w:p><w:r><w:t>Hel</w:t></w:r><w:r><w:t>lo</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>there</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>   you</w:t></w:r></w:p>';

		expect(paras(docx(body))).toEqual(['Hello there you']);
	});

	it('know a heading by its style, by its outline level, and a list item by its numbering', () => {
		const body =
			p('A', 'Heading3') +
			p('B', 'Title') +
			'<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>C</w:t></w:r></w:p>' +
			'<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>D</w:t></w:r></w:p>';
		const doc = parsed(docx(body));

		expect(doc.paragraphs.map((x) => [x.level ?? 0, Boolean(x.list)])).toEqual([
			[3, false],
			[1, false],
			[2, false],
			[0, true]
		]);
	});

	it('keep inserted text, drop deleted text, and read inside content controls', () => {
		const body =
			'<w:p><w:ins w:id="1"><w:r><w:t>new </w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText>old </w:delText></w:r></w:del><w:r><w:t>text</w:t></w:r></w:p>' +
			'<w:sdt><w:sdtContent><w:p><w:r><w:t>in a control</w:t></w:r></w:p></w:sdtContent></w:sdt>';

		expect(paras(docx(body))).toEqual(['new text', 'in a control']);
	});

	it('read table cells as paragraphs in order, in a table block', () => {
		const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`;
		const body =
			p('before') +
			`<w:tbl><w:tr>${cell('a1')}${cell('b1')}</w:tr><w:tr>${cell('a2')}${cell('b2')}</w:tr></w:tbl>` +
			p('after');
		const doc = parsed(docx(body));

		expect(doc.paragraphs.map((x) => x.text)).toEqual(['before', 'a1', 'b1', 'a2', 'b2', 'after']);

		const table = doc.blocks.find((b) => b.kind === 'table');

		expect(
			table?.kind === 'table' && table.rows.map((r) => r.map((c) => c.map((x) => x.n)))
		).toEqual([
			[[2], [3]],
			[[4], [5]]
		]);
	});
});

describe('what a Word file holds that is never drawn', () => {
	it('is skipped and counted: pictures, drawings, old-style pictures, embedded objects, with the words in their text boxes', () => {
		const body =
			p('kept') +
			'<w:p><w:r><w:drawing><wp:inline xmlns:wp="x"><w:txbxContent><w:p><w:r><w:t>in a drawing</w:t></w:r></w:p></w:txbxContent></wp:inline></w:drawing></w:r></w:p>' +
			'<w:p><w:r><w:pict><w:txbxContent><w:p><w:r><w:t>in a pict</w:t></w:r></w:p></w:txbxContent></w:pict></w:r><w:r><w:object><w:t>in an object</w:t></w:object></w:r></w:p>' +
			'<w:p><w:r><w:t>and</w:t></w:r><mc:AlternateContent xmlns:mc="m"><mc:Choice><w:drawing/></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:p>';
		const doc = parsed(docx(body));

		expect(doc.paragraphs.map((x) => x.text)).toEqual(['kept', 'and']);
		expect(doc.pictures).toBe(4);
	});

	it('is not text: field codes, instructions and deleted text', () => {
		const body =
			'<w:p><w:r><w:t>total </w:t></w:r><w:r><w:instrText>HYPERLINK "http://evil.example"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>';

		expect(paras(docx(body))).toEqual(['total']);
	});
});

describe('links', () => {
	const doc = (target: string, external = true) =>
		docx(link('rId1', 'the page'), {
			rels: rels([{ external, id: 'rId1', target, type: 'hyperlink' }])
		});

	it('are text: the words, then the address in brackets, for a web or mail address only', () => {
		expect(paras(doc('https://example.com/a'))).toEqual(['the page [https://example.com/a]']);
		expect(paras(doc('mailto:a@example.com'))).toEqual(['the page [mailto:a@example.com]']);
	});

	it('show only the words for any other kind of address (a script, a file, a data address, a local path), and for one the file does not define', () => {
		for (const target of [
			'javascript:alert(1)',
			'file:///etc/passwd',
			'data:text/html,x',
			'C:\\Windows\\x.exe',
			'\\\\server\\share',
			'#bookmark'
		]) {
			expect(paras(doc(target))).toEqual(['the page']);
		}

		expect(paras(docx(link('rId9', 'the page')))).toEqual(['the page']);
	});

	it('clip a long address and fold its spacing', () => {
		const [text] = paras(doc(`https://example.com/${'a'.repeat(1000)}`));

		expect(text.length).toBeLessThan(260);
	});

	it('say the address once when the words already are the address', () => {
		expect(
			paras(
				docx(link('rId1', 'https://example.com'), {
					rels: rels([
						{ external: true, id: 'rId1', target: 'https://example.com', type: 'hyperlink' }
					])
				})
			)
		).toEqual(['https://example.com']);
	});
});

describe('text that tries to be something else', () => {
	it('stays text: markup, scripts and event handlers are just words', () => {
		const hostile =
			'<script>window.__pwned=1</script><img src=x onerror="window.__pwned=2"> <a href="javascript:1">x</a>';

		expect(paras(docx(p(hostile)))).toEqual([hostile]);
	});

	it('loses invisible and direction-changing characters (a control character is not even valid XML: that file is refused)', () => {
		expect(paras(docx(p('a\u202Eb\u200Bc\u{E0041}d\u00ADe')))).toEqual(['abcde']);
		expect(parseDocx(docx(p('a\u0007b')))).toEqual({ ok: false, reason: 'bad' });
	});
});

describe('files that are refused', () => {
	it('a document with a DOCTYPE or an entity (the way a small XML file grows into a huge one)', () => {
		const bomb =
			'<?xml version="1.0"?><!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&b;</w:t></w:r></w:p></w:body></w:document>';
		const bytes = zipSync({ 'word/document.xml': strToU8(bomb) });

		expect(parseDocx(bytes)).toEqual({ ok: false, reason: 'bad' });
	});

	it('XML that does not parse, a root that is not a Word document, and bytes that are not a Word file', () => {
		expect(parseDocx(docxRaw('<w:document><w:body>'))).toEqual({ ok: false, reason: 'bad' });
		expect(parseDocx(docxRaw('<html><body><p>hi</p></body></html>'))).toEqual({
			ok: false,
			reason: 'bad'
		});
		expect(parseDocx(strToU8('plain'))).toEqual({ ok: false, reason: 'not-docx' });
	});
});

describe('very large documents', () => {
	it('stop at the paragraph cap and say the rest was cut', () => {
		const body = Array.from({ length: ASK_DOCX.MAX_PARAGRAPHS + 500 }, (_, i) =>
			p(`paragraph ${i + 1}`)
		).join('');
		const doc = parsed(docx(body));

		expect(doc.paragraphs).toHaveLength(ASK_DOCX.MAX_PARAGRAPHS);
		expect(doc.cut).toBe(true);
	});

	it('cut one huge paragraph, and stop when all the words together pass the cap', () => {
		const one = parsed(docx(p('w'.repeat(ASK_DOCX.MAX_PARAGRAPH_CHARS * 3))));

		expect(one.paragraphs[0].text.length).toBeLessThanOrEqual(ASK_DOCX.MAX_PARAGRAPH_CHARS);
		expect(one.cut).toBe(true);

		const many = parsed(
			docx(Array.from({ length: 200 }, () => p('x'.repeat(ASK_DOCX.MAX_PARAGRAPH_CHARS))).join(''))
		);

		expect(many.paragraphs.reduce((n, x) => n + x.text.length, 0)).toBeLessThanOrEqual(
			ASK_DOCX.MAX_TEXT_CHARS
		);
		expect(many.cut).toBe(true);
	});

	it('refuse nesting that is far deeper than any real document (tables in tables)', () => {
		let body = p('deep');

		for (let i = 0; i < ASK_DOCX.MAX_DEPTH + 20; i++)
			body = `<w:tbl><w:tr><w:tc>${body}</w:tc></w:tr></w:tbl>`;

		expect(parseDocx(docx(body))).toEqual({ ok: false, reason: 'bad' });
	});
});

function docxRaw(documentText: string): Uint8Array {
	return zipSync({ 'word/document.xml': strToU8(documentText) });
}

describe('tables with a flood of cells (review of #739)', () => {
	const cells = (n: number) => '<w:tc/>'.repeat(n);
	const table = (n: number) =>
		`<w:tbl><w:tr><w:tc>${p('only text')}</w:tc>${cells(n)}</w:tr></w:tbl>`;

	it('count every cell: 300,000 empty ones are cut to the cell budget, fast, and the page says so', () => {
		const started = performance.now();
		const doc = parsed(docx(table(300_000)));

		expect(performance.now() - started).toBeLessThan(2000);
		expect(doc.cut).toBe(true);

		const t = doc.blocks.find((b) => b.kind === 'table');

		expect(t?.kind === 'table' && t.rows.reduce((n, r) => n + r.length, 0)).toBeLessThanOrEqual(
			ASK_DOCX.MAX_CELLS
		);
		expect(doc.paragraphs.map((x) => x.text)).toEqual(['only text']);
	});

	it('refuse a file with more elements than any document has (1,100,000 empty cells in 11 KB), without building them', () => {
		const started = performance.now();

		expect(parseDocx(docx(table(1_100_000)))).toEqual({ ok: false, reason: 'too-big' });
		expect(performance.now() - started).toBeLessThan(1500);
	});

	it('the element cap counts OPENING tags only: a very long real document is shown cut, not refused as too big (C-360)', () => {
		// 80,000 paragraphs = 320,000 elements but 640,000 "<" characters; closing tags, comments and processing instructions are not elements
		const started = performance.now();
		const doc = parsed(docx(`<!-- c -->${p('a').repeat(80_000)}`));

		expect(doc.cut).toBe(true);
		expect(doc.paragraphs.length).toBe(ASK_DOCX.MAX_PARAGRAPHS);
		expect(performance.now() - started).toBeLessThan(4000);
	});

	it('keep at most 64 columns, drop empty cells at the end of a row and rows with nothing in them', () => {
		const row = (n: number) => `<w:tr><w:tc>${p('a')}</w:tc>${cells(n)}</w:tr>`;
		const doc = parsed(docx(`<w:tbl>${row(100)}<w:tr>${cells(3)}</w:tr>${row(0)}</w:tbl>`));
		const t = doc.blocks.find((b) => b.kind === 'table');

		expect(t?.kind === 'table' && t.rows.map((r) => r.length)).toEqual([1, 1]);
		expect(doc.cut).toBe(true);
	});
});
