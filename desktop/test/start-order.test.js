'use strict';
// C-90 step 6 review: a copy opened straight from the disk image (outside Applications, no model yet) must meet "Move Margin to Applications first"
// BEFORE any check of the programs inside the app. A blocked helper must never win over the Move page. In a signed or --skip-runtime build the helpers
// are never blocked, so only this test (and the source-order test below) guards it; the packaged smoke cannot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { shouldCheckHelpers } = require('../firstrun/gate');

test('outside Applications with no model (first run): the helper check is skipped, the Move page comes first', () => {
	assert.equal(shouldCheckHelpers({ route: 'firstrun', inApplications: false }), false);
});

test('in Applications, or not first run: the helpers are checked as before', () => {
	assert.equal(shouldCheckHelpers({ route: 'firstrun', inApplications: true }), true);
	assert.equal(shouldCheckHelpers({ route: 'chat', inApplications: true }), true);
	assert.equal(shouldCheckHelpers({ route: 'chat', inApplications: false }), true, 'a returning person outside Applications still has the helpers checked');
});

test('a blocked helper does NOT win outside Applications: the decision never reaches the check', () => {
	let ran = 0;
	const check = () => { ran++; return { ok: false, helper: 'llama-server' }; };
	const helpers = shouldCheckHelpers({ route: 'firstrun', inApplications: false }) ? check() : { ok: true };

	assert.equal(helpers.ok, true);
	assert.equal(ran, 0);
});

test('main.js asks the gate BEFORE it runs the helper check (the order, in the source)', () => {
	const text = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
	const body = text.slice(text.indexOf('async function startUp()'));
	const ask = body.indexOf('shouldCheckHelpers(');
	const run = body.indexOf('await checkHelpers(');

	assert.ok(ask > 0 && run > 0 && ask < run, `asks at ${ask}, checks at ${run}`);
	assert.match(body, /shouldCheckHelpers\([^)]*\) \? await checkHelpers\(/, 'the check only runs when the gate allows it');
});
