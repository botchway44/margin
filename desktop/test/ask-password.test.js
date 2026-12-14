'use strict';
// The password rule of the page script (docs/plans/select-and-ask.md 1.5, review of #740 R3): a page "with a password box" gives nothing. A box is a visible
// input of type password, or one that says it is for a password (autocomplete current-password, new-password, one-time-code; a name, id, label or placeholder
// that says so: the "show password" eye flips the type to text, and the picture would show it), in the page, in an OPEN shadow root, or in a same-origin frame.
// Not covered, and said so in docs/SECURITY.md: closed shadow roots and cross-origin frames cannot be looked into.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../browser/page_script.js'), 'utf8');

function node(tag, { attrs = {}, type = '', name = '', id = '', children = [], shadow = null, frame, text = '', labels = [] } = {}) {
	const n = { tagName: tag.toUpperCase(), attrs, type, name, id, children, shadowRoot: shadow, parentElement: null, innerText: text, rect: { left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20 } };

	n.getAttribute = (k) => (k in attrs ? attrs[k] : null);
	n.getBoundingClientRect = () => ({ ...n.rect });
	n.closest = () => null;
	n.labels = labels;
	Object.defineProperty(n, 'contentDocument', { get: () => { if (frame === 'cross') throw new Error('blocked a frame with another origin'); return frame ?? null; } });
	for (const c of children) c.parentElement = n;

	return n;
}

function all(root) {
	return root.children.flatMap((c) => [c, ...all(c)]);
}

function scope(children) {
	const root = { children, querySelector: () => null };
	const pick = (selector) => all(root).filter((n) => selector.split(',').some((s) => ({ input: n.tagName === 'INPUT', '*': true, 'body *': true, 'iframe': n.tagName === 'IFRAME', 'frame': n.tagName === 'FRAME', 'input[type=password]': n.tagName === 'INPUT' && n.type === 'password' })[s.trim()] === true));

	root.querySelectorAll = pick;

	return root;
}

function run(children, action, extra = {}) {
	const doc = scope(children);
	const document = { ...doc, title: 'T', body: { children, getBoundingClientRect: () => ({ width: 800, height: 600 }) }, documentElement: { scrollHeight: 600, scrollWidth: 800 }, elementFromPoint: () => null, querySelectorAll: doc.querySelectorAll };
	const window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, scrollX: 0, scrollY: 0, scrollTo(...a) { (extra.scrolled ??= []).push(a); }, getSelection: () => ({ toString: () => 'secret words' }) };
	const fn = new Function('document', 'window', 'location', 'getComputedStyle', 'CSS', `return (${SOURCE});`)(document, window, { href: 'https://example.test/' }, () => ({ display: 'block', visibility: 'visible' }), { escape: (s) => s });

	return JSON.parse(fn(action, { origin: 'viewport', marks: [], ...extra }));
}

const input = (o) => node('input', o);
const locked = (children) => ['probe', 'selection', 'context'].every((a) => run(children, a).password === true);
const open = (children) => ['probe', 'selection', 'context'].every((a) => run(children, a).password === false);

test('an ordinary form is not a password page', () => {
	assert.ok(open([input({ type: 'text', name: 'username' }), input({ type: 'search', name: 'q' }), input({ type: 'email', attrs: { autocomplete: 'email' } })]));
});

test('a visible input of type password is one (as before)', () => {
	assert.ok(locked([input({ type: 'password' })]));
});

test('the show-password eye (type flipped to text) is still one: autocomplete, name, id, label and placeholder say so', () => {
	assert.ok(locked([input({ type: 'text', attrs: { autocomplete: 'current-password' } })]));
	assert.ok(locked([input({ type: 'text', attrs: { autocomplete: 'new-password' } })]));
	assert.ok(locked([input({ type: 'text', attrs: { autocomplete: 'one-time-code' } })]));
	assert.ok(locked([input({ type: 'text', name: 'user_password' })]));
	assert.ok(locked([input({ type: 'text', id: 'loginPwd' })]));
	assert.ok(locked([input({ type: 'text', attrs: { 'aria-label': 'Your passcode' } })]));
	assert.ok(locked([input({ type: 'text', attrs: { placeholder: 'Enter password' } })]));
});

test('a password box inside an open shadow root, however deep, is one', () => {
	const inner = { children: [input({ type: 'password' })], querySelectorAll() { return all(inner); } };
	const host = node('div', { shadow: inner });
	const deepInner = { children: [host], querySelectorAll() { return all(deepInner); } };

	assert.ok(locked([host]));
	assert.ok(locked([node('section', { shadow: deepInner })]));
});

test('a password box inside a same-origin frame is one; a frame with another origin cannot be looked into and does not break the check', () => {
	const doc = { children: [input({ type: 'password' })], querySelectorAll() { return all(doc); } };

	assert.ok(locked([node('iframe', { frame: doc })]));
	assert.ok(open([node('iframe', { frame: 'cross' }), input({ type: 'text', name: 'q' })]));
	assert.ok(open([node('iframe', { frame: null })]));
});

test('a locked page answers with nothing: no selection words, no title, no marks', () => {
	const out = run([input({ type: 'text', attrs: { autocomplete: 'current-password' } })], 'selection');

	assert.deepEqual(out, { password: true, text: '' });

	const ctx = run([input({ type: 'password' })], 'context');

	assert.equal(ctx.title, '');
	assert.equal(ctx.selection, '');
});

test('round 2: card and security-code boxes, a bare "pass" name, and a label that says password are one', () => {
	for (const a of ['cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year']) assert.ok(locked([input({ type: 'text', attrs: { autocomplete: a } })]), a);
	assert.ok(locked([input({ type: 'text', name: 'pass' })]));
	assert.ok(locked([input({ type: 'text', id: 'user-pass' })]));
	assert.ok(locked([input({ type: 'text', name: 'pass_confirm' })]));
	assert.ok(locked([input({ type: 'text', name: 'cvv' })]));
	assert.ok(locked([input({ type: 'text', name: 'field1', labels: [{ textContent: 'Your password' }] })]));
});

test('round 2: a page that merely says "pass" or "password" in other ways is NOT refused', () => {
	assert.ok(open([input({ type: 'text', name: 'passenger' }), input({ type: 'text', id: 'compass' }), input({ type: 'text', name: 'bypass_rules' })]));
	assert.ok(open([input({ type: 'text', name: 'q', labels: [{ textContent: 'Search the help centre' }] })]));
	assert.ok(open([input({ type: 'text', attrs: { autocomplete: 'cc-name' } }), input({ type: 'text', attrs: { autocomplete: 'email' } })]));
});

test('a point mark on the whole page is found WITHOUT scrolling the page (the page could watch the scroll and learn where the person pointed) (C-362)', () => {
	const hit = node('p', { text: 'Rent is due' });

	hit.rect = { left: 10, top: 1500, width: 200, height: 20, right: 210, bottom: 1520 };
	hit.childNodes = [{ nodeType: 3, nodeValue: 'Rent is due' }];

	const extra = { marks: [{ id: 'a', kind: 'point', x: 50, y: 1510 }], origin: 'page', scrolled: [] };
	const out = run([hit], 'context', extra);

	assert.deepEqual(extra.scrolled, [], 'the page was scrolled');
	assert.equal(out.marks[0].text, 'Rent is due');
	assert.equal(out.marks[0].tag, 'p');
});
