'use strict';
// The site a person approved for a signed-in browser call is checked by the browser itself when the call runs (browser/host-guard.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { guardAct, guardInput, guardOpen, guardRead, movedAway, movedText, redirectedText, siteOf } = require('../browser/host-guard');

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

test('only about:blank is a page with no site; blob: belongs to its maker; data:, file: and the rest never match an approved site', () => {
	assert.equal(siteOf('about:blank'), '');
	assert.equal(siteOf('blob:https://www.mail.test/6f1c'), 'mail.test');
	for (const url of ['data:text/html,hi', 'file:///etc/hosts', 'javascript:1', 'about:srcdoc', 'chrome://gpu', 'blob:null/x', '']) assert.equal(siteOf(url), null, url);
	for (const url of ['data:text/html,hi', 'file:///etc/hosts', 'about:srcdoc']) {
		assert.equal(movedAway(url, ''), true, url); // not even the empty approved site
		assert.equal(movedAway(url, 'mail.test'), true, url);
	}
	assert.equal(movedAway('blob:https://evil.test/1', 'mail.test'), true);
	assert.equal(movedAway('blob:https://mail.test/1', 'mail.test'), false);
});

test('an open that landed on another site closes the tab and hands back nothing of the page', () => {
	const closed = [];
	const moved = guardOpen({ tab: 'app-3', url: 'https://evil.test/', title: 'secret' }, 'mail.test', (id) => closed.push(id));

	assert.equal(moved.ok, false);
	assert.deepEqual(closed, ['app-3']);
	assert.equal(moved.error, redirectedText('https://evil.test/', 'mail.test'));
	assert.equal(JSON.stringify(moved).includes('secret'), false);
	const same = guardOpen({ tab: 'app-4', url: 'https://mail.test/in', title: 't' }, 'mail.test', (id) => closed.push(id));

	assert.equal(same.ok, true);
	assert.deepEqual(closed, ['app-3']); // the right site is left open
});

test('a read counts only if the tab is still on the approved site after it settled', async () => {
	let url = 'https://mail.test/';
	const wc = { getURL: () => url };
	const settled = [];
	const value = { ok: true, text: 'inbox' };

	assert.equal(await guardRead(wc, 'mail.test', async () => settled.push(1), value), value);
	assert.equal(settled.length, 1);
	const left = await guardRead(wc, 'mail.test', async () => { url = 'https://evil.test/'; }, value); // it starts leaving right after the read

	assert.equal(left.ok, false);
	assert.equal(JSON.stringify(left).includes('inbox'), false);
	assert.equal(await guardRead(wc, undefined, async () => { throw new Error('a job is never waited on'); }, value), value);
});

test('an act that took the page to another site shows nothing of that page', () => {
	assert.equal(guardAct({ url: 'https://mail.test/b', title: 'ok' }, 'mail.test').ok, true);
	const gone = guardAct({ url: 'https://evil.test/', title: 'Evil title' }, 'mail.test');

	assert.equal(gone.ok, false);
	assert.equal(JSON.stringify(gone).includes('evil'), false);
	assert.equal(JSON.stringify(gone).includes('Evil'), false);
});

test('right before an input event the tab must be on the approved site and not loading', () => {
	const page = (url, loading) => ({ getURL: () => url, isLoading: () => loading });

	assert.doesNotThrow(() => guardInput(page('https://mail.test/', false), 'mail.test'));
	assert.throws(() => guardInput(page('https://evil.test/', false), 'mail.test'), /evil\.test/);
	assert.throws(() => guardInput(page('https://mail.test/', true), 'mail.test'), /still loading/);
	assert.doesNotThrow(() => guardInput(page('https://anywhere.test/', true), undefined)); // a job carries no approved site
});

test('the controller really calls each guard (a removed call is caught here and by the mutation runs)', () => {
	const src = fs.readFileSync(path.join(__dirname, '../browser/controller.js'), 'utf8');

	assert.match(src, /guardOpen\(await openUrl\([^\n]*args\.expectHost, closeTab\)/);
	assert.match(src, /const stayed = \(value\) => guardRead\(/);
	assert.match(src, /const afterAct = \(here\) => guardAct\(/);
	assert.match(src, /const check = \(\) => guardInput\(/);
	assert.equal((src.match(/stayed\(/g) || []).length >= 3, true); // snapshot, screenshot, eval
	assert.equal((src.match(/afterAct\(/g) || []).length >= 4, true); // click, type, press and back/close
	assert.equal((src.match(/click\(wc, found\.at\.x, found\.at\.y, check, \{/g) || []).length, 1);
	assert.match(src, /hover\(wc, at\.x, at\.y, check\)/); // the model's pointer moves are checked like a click
	assert.match(src, /live\(\);\n\t+check\(\);\n\t+await attachFile/); // an upload is checked right before the file is attached
	assert.match(src, /key\(wc, 'Enter', check\)/);
	assert.match(src, /key\(wc, String\(args\.key\), check\)/);
	assert.match(src, /\n\t+check\(\);\n\t+wc\.focus\(\);/); // before typing
	assert.match(src, /action === 'eval'\) \{\n\t+check\(\);[^\n]*\n\t+const value = await wc\.executeJavaScript/); // before running code
});
