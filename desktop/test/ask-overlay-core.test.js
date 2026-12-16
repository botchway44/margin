// The overlay page's own rules (desktop/browser/ask-overlay-core.js): the toolbar's steps for the room it has, which way a menu opens, a key on the grip, Escape in the comment box.
const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeStep, gripKey, menuSide, tierFor, widthOf } = require('../browser/ask-overlay-core');

test('the measured width: nine 36 px buttons and the grip are 372 px', () => {
	assert.equal(widthOf(9, 36), 372);
});

test('the steps by room: full, small, tiny, micro, with 36 px buttons', () => {
	assert.equal(tierFor(500, false), 'full');
	assert.equal(tierFor(436, false), 'full');
	assert.equal(tierFor(435, false), 'small');
	assert.equal(tierFor(372, false), 'small');
	assert.equal(tierFor(371, false), 'tiny');
	assert.equal(tierFor(300, false), 'tiny');
	assert.equal(tierFor(296, false), 'tiny');
	assert.equal(tierFor(295, false), 'micro');
	assert.equal(tierFor(1, false), 'micro');
});

test('touch widths (44 px buttons) still fit a 320 px panel: 304 px of room is the micro step, and the micro step is narrower than that', () => {
	assert.equal(tierFor(304, true), 'micro');
	assert.ok(widthOf(5, 44) <= 304, `${widthOf(5, 44)}`);
	assert.equal(tierFor(700, true), 'full');
});

test('no room measured (zero) is the full step', () => {
	assert.equal(tierFor(0, false), 'full');
	assert.equal(tierFor(NaN, true), 'full');
});

test('a menu opens up while there is room above, else down, else up (it scrolls)', () => {
	assert.equal(menuSide({ above: 200, below: 10 }, 130), 'up');
	assert.equal(menuSide({ above: 20, below: 200 }, 130), 'down');
	assert.equal(menuSide({ above: 20, below: 30 }, 130), 'up');
	assert.equal(menuSide(null, 130), 'up');
});

test('the grip: arrows move 8 px, Shift+arrows 40, Home resets, anything else is nothing', () => {
	assert.deepEqual(gripKey('ArrowLeft', false), { dx: -8, dy: 0 });
	assert.deepEqual(gripKey('ArrowRight', false), { dx: 8, dy: 0 });
	assert.deepEqual(gripKey('ArrowUp', true), { dx: 0, dy: -40 });
	assert.deepEqual(gripKey('ArrowDown', true), { dx: 0, dy: 40 });
	assert.deepEqual(gripKey('Home', false), { reset: true });
	for (const k of ['Enter', ' ', 'a', 'Tab', 'End']) assert.equal(gripKey(k, false), null);
});

test('Escape in the comment box clears the words first, then closes', () => {
	assert.equal(escapeStep('hello'), 'clear');
	assert.equal(escapeStep(' '), 'clear');
	assert.equal(escapeStep(''), 'close');
	assert.equal(escapeStep(undefined), 'close');
});
