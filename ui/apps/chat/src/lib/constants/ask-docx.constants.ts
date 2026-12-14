/**
 * Word files in the side panel (docs/plans/select-and-ask.md 3.7, S5). A .docx is a stranger's zip, so every size is capped and judged BEFORE the work is done:
 * the file, the number of parts, what the two parts we read inflate to, and then what is drawn (paragraphs, characters, nesting).
 */
export const ASK_DOCX = {
	/** an address kept after a link's words */
	MAX_ADDRESS: 200,
	/** cells and rows drawn in all the tables together (a table of empty cells costs the page as much as one of words) */
	MAX_CELLS: 5000,
	/** columns kept in one row */
	MAX_COLUMNS: 64,
	/** nesting of tables in tables, content controls and the like: real files stay under ten */
	MAX_DEPTH: 40,
	/** elements (opening tags) in word/document.xml, counted before the browser builds them (a 100-page report has about 100,000) */
	MAX_ELEMENTS: 400_000,
	/** parts in the zip (a real document has about fifteen; pictures and fonts make a few hundred) */
	MAX_ENTRIES: 2000,
	/** the file as the store serves it (the store refuses more: `MAX_SERVE`) */
	MAX_FILE_BYTES: 10 * 1024 * 1024,
	/** words of one paragraph that are kept (the rest is cut, and the page says so) */
	MAX_PARAGRAPH_CHARS: 20_000,
	/** paragraphs drawn (a 100-page report has about 2,000) */
	MAX_PARAGRAPHS: 5000,
	/** word/_rels/document.xml.rels, inflated */
	MAX_RELS_BYTES: 1_000_000,
	/** every paragraph's words together */
	MAX_TEXT_CHARS: 1_500_000,
	/** word/document.xml, inflated: the words of a 100-page report are about 2 MB of it */
	MAX_XML_BYTES: 8_000_000
} as const;
