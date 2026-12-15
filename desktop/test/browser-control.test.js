'use strict';
// Key combinations for the model's browser_press (browser/control.js): which are sent as typed and which are refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_WAIT_MS, parseKey, sendKey, waitMs } = require('../browser/control');

test('a plain key keeps working as before', () => {
	assert.deepEqual(parseKey('Enter'), { code: 'Enter', modifiers: [], text: '\r' });
	assert.deepEqual(parseKey('escape'), { code: 'Esc', modifiers: [], text: '' });
	assert.deepEqual(parseKey('ArrowDown'), { code: 'Down', modifiers: [], text: '' });
	assert.deepEqual(parseKey('a'), { code: 'a', modifiers: [], text: 'a' });
	assert.deepEqual(parseKey('F5'), { code: 'F5', modifiers: [], text: '' });
	assert.deepEqual(parseKey('Space'), { code: 'Space', modifiers: [], text: ' ' });
	assert.deepEqual(parseKey('+'), { code: '+', modifiers: [], text: '+' });
});

test('a combination names its modifiers and types no text', () => {
	assert.deepEqual(parseKey('Control+A'), { code: 'A', modifiers: ['control'], text: '' });
	assert.deepEqual(parseKey('Meta+Shift+T'), { code: 'T', modifiers: ['meta', 'shift'], text: '' });
	assert.deepEqual(parseKey('cmd+l'), { code: 'l', modifiers: ['meta'], text: '' });
	assert.deepEqual(parseKey('Shift+a'), { code: 'a', modifiers: ['shift'], text: 'A' });
	assert.deepEqual(parseKey('Alt+ArrowLeft'), { code: 'Left', modifiers: ['alt'], text: '' });
});

test('copy, cut, paste, quit and close-window are refused, in any spelling', () => {
	for (const combo of ['Control+C', 'Meta+c', 'cmd+V', 'Ctrl+x', 'Meta+Shift+C', 'Control+Alt+V']) assert.throws(() => parseKey(combo), /clipboard/, combo);
	for (const combo of ['Meta+Q', 'Control+w', 'command+W']) assert.throws(() => parseKey(combo), /quit or close/, combo);
});

test('a plain c, v, x, q or w (no Control or Meta) is just a letter', () => {
	for (const letter of ['c', 'v', 'x', 'q', 'w', 'Shift+C']) assert.doesNotThrow(() => parseKey(letter), letter);
});

test('nonsense is refused with a sentence', () => {
	assert.throws(() => parseKey(''), /no key/);
	assert.throws(() => parseKey('Hyper+A'), /unknown key "Hyper"/);
	assert.throws(() => parseKey('Control+Banana'), /unknown key "Banana"/);
});

test('a combination is sent with its modifiers on every event, and types no text', () => {
	const sent = [];

	sendKey({ sendInputEvent: (e) => sent.push(e) }, parseKey('Control+A'));
	assert.deepEqual(sent, [{ type: 'keyDown', keyCode: 'A', modifiers: ['control'] }, { type: 'keyUp', keyCode: 'A', modifiers: ['control'] }]);
	sent.length = 0;
	sendKey({ sendInputEvent: (e) => sent.push(e) }, parseKey('Enter'));
	assert.deepEqual(sent.map((e) => e.type), ['keyDown', 'char', 'keyUp']);
	assert.ok(sent.every((e) => !('modifiers' in e)));
});

test('how long a wait may be: at least 100 ms, at most 15 s, 5 s when not said', () => {
	assert.equal(MAX_WAIT_MS, 15000);
	assert.equal(waitMs(undefined), 5000);
	assert.equal(waitMs('x'), 5000);
	assert.equal(waitMs(1), 100);
	assert.equal(waitMs(999999), 15000);
	assert.equal(waitMs(2500.4), 2500);
});
