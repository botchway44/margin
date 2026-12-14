// "Pin Selected Words": only the selected words, the page's address and its title leave the page, and only for a web address.
const test = require('node:test');
const assert = require('node:assert/strict');
const { pinWordsOf } = require('../browser/pin-words');

test('keeps the selected words, the address and the title, nothing else', () => {
	assert.deepEqual(pinWordsOf('  the launch is May 4  ', 'https://example.com/a?b=1', 'Launch plan'), { text: 'the launch is May 4', title: 'Launch plan', url: 'https://example.com/a?b=1' });
});

test('keeps nothing without words or without a web address', () => {
	assert.equal(pinWordsOf('   ', 'https://example.com', 't'), null);
	assert.equal(pinWordsOf(undefined, 'https://example.com', 't'), null);
	assert.equal(pinWordsOf('words', 'file:///etc/passwd', 't'), null);
	assert.equal(pinWordsOf('words', 'about:blank', 't'), null);
	assert.equal(pinWordsOf('words', 'javascript:alert(1)', 't'), null);
	assert.equal(pinWordsOf('words', 'https://x.test/' + 'a'.repeat(2000), 't'), null);
});

test('a page cannot make the words longer than a pin keeps, and a missing title is empty', () => {
	const words = pinWordsOf('w'.repeat(9000), 'https://example.com', undefined);

	assert.equal(words.text.length, 4000);
	assert.equal(words.title, '');
});

test('one checker for pins and asks: pageWordsOf is the same rule', () => {
	const { pageWordsOf } = require('../browser/pin-words');

	assert.deepEqual(pageWordsOf('  words ', 'https://example.com/a', 'T'), pinWordsOf('  words ', 'https://example.com/a', 'T'));
	assert.equal(pageWordsOf('words', 'file:///etc/passwd', 't'), null);
	assert.equal(pageWordsOf('w'.repeat(9000), 'https://example.com', 't').text.length, 4000);
});
