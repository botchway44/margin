// "Show the agent's pointer": on by default, kept across a restart, and a damaged file means the default.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCursorPref } = require('../browser/cursor-pref');

test('on by default, in memory with no folder', () => {
	const p = createCursorPref(null);

	assert.equal(p.get(), true);
	assert.equal(p.set(false), false);
	assert.equal(p.get(), false);
});

test('a change is kept for the next run, and only exactly true turns it on', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-'));

	createCursorPref(dir).set(false);
	assert.equal(createCursorPref(dir).get(), false);
	const again = createCursorPref(dir);

	again.set('yes');
	assert.equal(again.get(), false, 'a string is not a yes');
	again.set(true);
	assert.equal(createCursorPref(dir).get(), true);
});

test('a file that cannot be read means the default (on)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-'));

	fs.writeFileSync(path.join(dir, 'browser-cursor.json'), '{nope');
	assert.equal(createCursorPref(dir).get(), true);
});
