'use strict';
// The site a person approved for a signed-in browser call is checked by the browser itself when the call runs (browser/host-guard.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { movedAway, movedText, redirectedText, siteOf } = require('../browser/host-guard');

test('a call that carries no approved site (a scheduled job) is never held back', () => {
	assert.equal(movedAway('https://anywhere.test/', undefined), false);
});

test('the same site passes, with or without www, whatever the path or the case', () => {
	assert.equal(movedAway('https://mail.test/inbox', 'mail.test'), false);
	assert.equal(movedAway('https://www.mail.test/inbox', 'mail.test'), false);
	assert.equal(movedAway('https://mail.test/', 'www.Mail.test'), false);
});

test('another site does not pass: a redirect, or a page that changed its own address', () => {
	assert.equal(movedAway('https://evil.test/', 'mail.test'), true);
	assert.equal(movedAway('https://mail.test.evil.test/', 'mail.test'), true); // a look-alike is another site
	assert.equal(movedAway('https://evilmail.test/', 'mail.test'), true);
	assert.equal(movedAway('about:blank', 'mail.test'), true);
	assert.equal(movedAway('not an address', 'mail.test'), true);
});

test('an empty approved site only matches a page with no site', () => {
	assert.equal(movedAway('about:blank', ''), false);
	assert.equal(movedAway('https://mail.test/', ''), true);
});

test('what the model is told names both sites and says nothing was read', () => {
	const moved = movedText('https://evil.test/x', 'mail.test');

	assert.ok(moved.includes('evil.test') && moved.includes('mail.test') && /nothing was done or read/i.test(moved));
	const redirected = redirectedText('https://evil.test/x', 'mail.test');

	assert.ok(redirected.includes('evil.test') && /closed/.test(redirected) && /nothing was read/i.test(redirected));
	assert.equal(siteOf('https://www.a.test/'), 'a.test');
});
