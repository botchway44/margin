'use strict';
// The page function must never hand back text that ends in half an emoji. A lone UTF-16 half (a surrogate with no partner) is valid in
// JavaScript but not in JSON text read by the model server: it refuses the whole request ("surrogate U+D800..U+DBFF must be followed by...").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./fixtures/markup-page');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../browser/page_script.js'), 'utf8');
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

function run(page, action, arg) {
	const fn = new Function('document', 'window', 'location', 'getComputedStyle', 'CSS', `return (${SOURCE});`)(page.document, page.window, page.location, page.getComputedStyle, page.CSS);

	return JSON.parse(fn(action, arg));
}

test('selection cut at 4,000 characters never ends in half an emoji', () => {
	const out = run(build({ selection: 'a'.repeat(3999) + '😀' + 'b'.repeat(20) }), 'selection');

	assert.ok(out.text.length <= 4000);
	assert.ok(!LONE.test(out.text), 'a lone surrogate was left at the cut');
	assert.ok(out.text.startsWith('a'.repeat(3999)));
});

test('a cut that falls between two emoji keeps whole emoji only', () => {
	const out = run(build({ selection: '😀'.repeat(3000) }), 'selection');

	assert.ok(!LONE.test(out.text));
	assert.equal(out.text.length % 2, 0);
});

test('the words clip (context) never ends in half an emoji either', () => {
	const out = run(build({ selection: 'abc😀efg' }), 'context', { marks: [], max: 5 });

	assert.ok(!LONE.test(out.selection), 'a lone surrogate was left at the cut');
	assert.ok(out.selection.endsWith('…'));
});

test('text that is cut but has no emoji is unchanged', () => {
	assert.equal(run(build({ selection: 'z'.repeat(9000) }), 'selection').text.length, 4000);
	assert.equal(run(build({ selection: 'abcdefgh' }), 'context', { marks: [], max: 5 }).selection, 'abcd…');
});
