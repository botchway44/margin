'use strict';
// Mark up on the Browser (docs/plans/annotate.md 5.1): the page function's "context" action returns, for each mark, the words under it.
// Run on a fixture page with known words and rectangles (fixtures/markup-page.js): what comes back must EQUAL the page's own text,
// nothing from the rest of the page, the password field's value never (a page with a password box is otherwise like any other: owner decision 2026-12-16), and the live page is left where it was.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WORDS, build } = require('./fixtures/markup-page');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../browser/page_script.js'), 'utf8');

function run(page, action, arg) {
	const fn = new Function('document', 'window', 'location', 'getComputedStyle', 'CSS', `return (${SOURCE});`)(page.document, page.window, page.location, page.getComputedStyle, page.CSS);

	return JSON.parse(fn(action, arg));
}

test('a point on a line of text answers with exactly that line, and a link answers with its address', () => {
	const out = run(build(), 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }, { id: 'b', kind: 'point', x: 50, y: 230 }] });

	assert.equal(out.marks.find((m) => m.id === 'a').text, WORDS.total);
	assert.equal(out.marks.find((m) => m.id === 'b').text, WORDS.link);
	assert.equal(out.marks.find((m) => m.id === 'b').href, 'https://example.test/invoice.pdf');
	assert.equal(out.title, WORDS.title);
	assert.equal(out.url, 'https://example.test/report');
});

test('a box answers with the words of what it touches, top to bottom, and nothing else', () => {
	const out = run(build(), 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'box', x: 0, y: 90, w: 500, h: 110 }] });

	assert.equal(out.marks[0].text, `${WORDS.total} ${WORDS.hostile}`);
	assert.ok(!out.marks[0].text.includes(WORDS.title));
	assert.ok(!out.marks[0].text.includes(WORDS.link));
});

test('a mark over empty space answers with no words (never the whole page)', () => {
	const out = run(build(), 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 700, y: 500 }] });

	assert.equal(out.marks[0].text, '');
});

test('words are clipped to 600 characters', () => {
	const page = build();

	page.document.querySelectorAll('body *')[1].innerText = 'x'.repeat(2000);
	const out = run(page, 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }] });

	assert.ok(out.marks[0].text.length <= 600);
});

test('a whole-page picture: a mark far down the page is found, and the live page is scrolled back to where it was', () => {
	const page = build();
	const out = run(page, 'context', { origin: 'page', marks: [{ id: 'a', kind: 'point', x: 50, y: 2010 }] });

	assert.equal(out.marks[0].text, 'Page footer far down');
	assert.equal(page.env.scrollY, 0);
});

test('the words the person had selected come back as the selection (clipped), and an empty selection as an empty string', () => {
	assert.equal(run(build({ selection: 'the words I had selected' }), 'context', { origin: 'viewport', marks: [] }).selection, 'the words I had selected');
	assert.equal(run(build(), 'context', { origin: 'viewport', marks: [] }).selection, '');
	assert.ok(run(build({ selection: 'y'.repeat(5000) }), 'context', { origin: 'viewport', marks: [] }).selection.length <= 600);
});

test('a page with a password box answers like any other: the marks, the title and the words selected on the page', () => {
	const out = run(build({ password: true, selection: 'the total' }), 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }] });

	assert.equal(out.marks[0].text, WORDS.total);
	assert.equal(out.title, WORDS.title);
	assert.equal(out.selection, 'the total');
});

test('with the keyboard in the password field the selection is the placeholder, and a point on the field gives the placeholder too', () => {
	const out = run(build({ focus: true, password: true, selection: 'secret words' }), 'context', { origin: 'viewport', marks: [{ id: 'p', kind: 'point', x: 50, y: 310 }] });

	assert.equal(out.selection, '[password field, value not read]');
	assert.deepEqual([out.marks[0].tag, out.marks[0].text], ['input', '[password field, value not read]']);
	assert.ok(!JSON.stringify(out).includes('secret'));
});

test('the probe gives the page size in CSS pixels (and no longer says anything of password boxes)', () => {
	const out = run(build({ password: true }), 'probe');

	assert.equal('password' in out, false);
	assert.deepEqual([out.width, out.height, out.pageHeight, out.scale], [800, 600, 3000, 2]);
});
