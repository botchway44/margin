'use strict';
// The page function's "selection" action (docs/plans/select-and-ask.md 3.8): only the words the person selected, clipped to 4,000. A page with a password box
// works like any other page (owner decision, 2026-12-16); a selection that sits in a password field is replaced by a fixed placeholder, never read.
// It returns no address and no title (those come from the tab, not from the page).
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

test('selection gives the selected words and only them', () => {
	const out = run(build({ selection: 'Total 1,240.00' }), 'selection');

	assert.deepEqual(out, { masked: false, text: 'Total 1,240.00' });
});

test('selection keeps line breaks and spacing of what was selected (it is quoted as it is)', () => {
	assert.equal(run(build({ selection: 'a\n\nb  c' }), 'selection').text, 'a\n\nb  c');
});

test('selection is clipped to 4,000 characters', () => {
	assert.equal(run(build({ selection: 'z'.repeat(9000) }), 'selection').text.length, 4000);
});

test('a page with a password box answers with the words selected on the page (the box is not the page)', () => {
	const out = run(build({ password: true, selection: 'Total 1,240.00' }), 'selection');

	assert.deepEqual(out, { masked: false, text: 'Total 1,240.00' });
});

test('a selection with the keyboard in the password field is replaced by the placeholder: the value is never read', () => {
	const out = run(build({ focus: true, password: true, selection: 'secret words' }), 'selection');

	assert.deepEqual(out, { masked: true, text: '[password field, value not read]' });
	assert.ok(!JSON.stringify(out).includes('secret'));
});

test('no selection is an empty string', () => {
	assert.equal(run(build(), 'selection').text, '');
});

test('the area words of the Ask menu can be asked for up to 4,000 characters; without a limit they stay at 600', () => {
	const page = build();

	page.document.querySelectorAll('body *')[1].innerText = 'x'.repeat(5000);
	assert.equal(run(page, 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }], max: 4000 }).marks[0].text.length, 4000);
	assert.ok(run(page, 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }] }).marks[0].text.length <= 600);
	assert.ok(run(page, 'context', { origin: 'viewport', marks: [{ id: 'a', kind: 'point', x: 100, y: 110 }], max: 99999 }).marks[0].text.length <= 4000);
	assert.ok(WORDS.title);
});
