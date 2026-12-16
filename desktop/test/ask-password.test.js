'use strict';
// The password rule of the page script (owner decision, 2026-12-16; docs/SECURITY.md): a page with a password box is a page like any other, and ONE thing is withheld: the VALUE
// of a password field. A password field is an input of type password, or one that says it is for a password (autocomplete current-password, new-password, one-time-code; a name,
// id, label or placeholder that says so: the "show password" eye flips the type to text), in the page, in an OPEN shadow root, or in a same-origin frame. With the keyboard in
// one, the selection is the fixed placeholder and nothing else; a point on one says the placeholder; the field's own text is never an answer. Closed shadow roots and frames
// of another origin cannot be looked into (nor can their fields be read): said in docs/SECURITY.md.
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

const PLACEHOLDER = '[password field, value not read]';

function run(children, action, extra = {}) {
	const doc = scope(children);
	const document = { ...doc, activeElement: extra.active ?? null, title: 'T', body: { children, getBoundingClientRect: () => ({ width: 800, height: 600 }) }, documentElement: { scrollHeight: 600, scrollWidth: 800 }, elementFromPoint: () => extra.hit ?? null, querySelectorAll: doc.querySelectorAll };
	const window = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, scrollX: 0, scrollY: 0, scrollTo(...a) { (extra.scrolled ??= []).push(a); }, getSelection: () => ({ toString: () => 'secret words' }) };
	const fn = new Function('document', 'window', 'location', 'getComputedStyle', 'CSS', `return (${SOURCE});`)(document, window, { href: 'https://example.test/' }, () => ({ display: 'block', visibility: 'visible' }), { escape: (s) => s });

	return JSON.parse(fn(action, { origin: 'viewport', marks: [], ...extra }));
}

const input = (o) => node('input', o);
/** the page selects 'secret words' with the keyboard in `field`: true when the answer is the placeholder and nothing of the words */
const masked = (field, children = [field]) => {
	const out = run(children, 'selection', { active: field });

	return out.masked === true && out.text === PLACEHOLDER && !JSON.stringify(out).includes('secret');
};
const open = (field, children = [field]) => run(children, 'selection', { active: field }).text === 'secret words';

test('a page with a password box answers every route like any other page (no refusal, no password flag)', () => {
	const box = input({ type: 'password' });

	for (const a of ['probe', 'selection', 'context']) assert.equal('password' in run([box], a), false, a);
	assert.equal(run([box], 'selection').text, 'secret words'); // the keyboard is not in the box: the words are the page's own
	assert.equal(run([box], 'context').title, 'T');
});

test('the keyboard in a password field: the selection is the placeholder, never the field', () => {
	assert.ok(masked(input({ type: 'password' })));
});

test('the show-password eye (type flipped to text) is still one: autocomplete, name, id, label and placeholder say so', () => {
	assert.ok(masked(input({ type: 'text', attrs: { autocomplete: 'current-password' } })));
	assert.ok(masked(input({ type: 'text', attrs: { autocomplete: 'new-password' } })));
	assert.ok(masked(input({ type: 'text', attrs: { autocomplete: 'one-time-code' } })));
	assert.ok(masked(input({ type: 'text', name: 'user_password' })));
	assert.ok(masked(input({ type: 'text', id: 'loginPwd' })));
	assert.ok(masked(input({ type: 'text', attrs: { 'aria-label': 'Your passcode' } })));
	assert.ok(masked(input({ type: 'text', attrs: { placeholder: 'Enter password' } })));
});

test('a script that flips the type after load, or renames the field, changes nothing: it is asked at the moment of reading', () => {
	const box = input({ type: 'password' });

	assert.ok(masked(box));
	box.type = 'text'; // the eye
	box.name = 'pwd';
	assert.ok(masked(box));
	const plain = input({ type: 'text', name: 'q' });

	assert.ok(open(plain));
	plain.name = 'passwd'; // a field a script makes into a password field after load
	assert.ok(masked(plain));
});

test('a field inside an open shadow root, however deep, or a same-origin frame: the keyboard in it is masked', () => {
	const box = input({ type: 'password' });
	const inner = { children: [box], activeElement: box, querySelectorAll() { return all(inner); } };
	const host = node('div', { shadow: inner });
	const deepInner = { children: [host], activeElement: host, querySelectorAll() { return all(deepInner); } };
	const deepHost = node('section', { shadow: deepInner });
	const doc = { children: [box], activeElement: box, querySelectorAll() { return all(doc); } };

	assert.ok(masked(host, [host]));
	assert.ok(masked(deepHost, [deepHost]));
	assert.ok(masked(node('iframe', { frame: doc }), [node('iframe', { frame: doc })]));
});

test('a frame of another origin cannot be looked into: it is never read, and does not break the answer', () => {
	const cross = node('iframe', { frame: 'cross' });
	const out = run([cross, input({ type: 'text', name: 'q' })], 'selection', { active: cross });

	assert.equal(out.masked, false);
	assert.equal(run([node('iframe', { frame: null })], 'selection', { active: node('iframe', { frame: null }) }).masked, false);
});

test('an ordinary field is not masked, and neither are words that only look like "pass": a passenger, a compass, a bypass', () => {
	for (const f of [input({ type: 'text', name: 'username' }), input({ type: 'search', name: 'q' }), input({ type: 'email', attrs: { autocomplete: 'email' } }), input({ type: 'text', name: 'passenger' }), input({ type: 'text', id: 'compass' }), input({ type: 'text', name: 'bypass_rules' }), input({ type: 'text', attrs: { autocomplete: 'cc-name' } })]) assert.ok(open(f));
	assert.ok(open(input({ type: 'text', name: 'q', labels: [{ textContent: 'Search the help centre' }] })));
});

test('card and security-code fields, a bare "pass" name and a label that says password are password fields', () => {
	for (const a of ['cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year']) assert.ok(masked(input({ type: 'text', attrs: { autocomplete: a } })), a);
	assert.ok(masked(input({ type: 'text', name: 'pass' })));
	assert.ok(masked(input({ type: 'text', id: 'user-pass' })));
	assert.ok(masked(input({ type: 'text', name: 'pass_confirm' })));
	assert.ok(masked(input({ type: 'text', name: 'cvv' })));
	assert.ok(masked(input({ type: 'text', name: 'field1', labels: [{ textContent: 'Your password' }] })));
});

test('a mark on a password field answers with the placeholder (and no field value ever, whatever a script put in it)', () => {
	const box = input({ type: 'password' });

	box.value = 'hunter2-SECRET-VALUE'; // set by a script after load, or by the browser's autofill
	const out = run([box], 'context', { hit: box, marks: [{ id: 'a', kind: 'point', x: 10, y: 10 }] });

	assert.deepEqual([out.marks[0].tag, out.marks[0].text], ['input', PLACEHOLDER]);
	for (const a of ['probe', 'selection', 'context']) assert.ok(!JSON.stringify(run([box], a, { active: box, hit: box })).includes('SECRET-VALUE'), a);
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

test('the rule applies to text-like fields only: a checkbox, radio, select or button keeps its state even when it is called password or pin', () => {
	for (const type of ['checkbox', 'radio', 'range', 'file', 'color', 'button', 'submit']) assert.ok(open(input({ type, name: 'rememberPassword' })), type);
	assert.ok(open(input({ type: 'checkbox', labels: [{ textContent: 'Show password' }] })));
	assert.ok(masked(input({ type: 'tel', name: 'pin' })));
	assert.ok(masked(input({ type: 'number', attrs: { 'aria-label': 'your PIN' } })));
});

test('ordinary words that only contain secret, token, pass or pin are not secret: Company secretary, Secretariat, Boarding pass number, Token count, a postal PIN code', () => {
	assert.ok(open(input({ type: 'text', name: 'q1', labels: [{ textContent: 'Company secretary' }] })));
	assert.ok(open(input({ type: 'text', name: 'q2', labels: [{ textContent: 'Secretariat' }] })));
	assert.ok(open(input({ type: 'text', name: 'q3', labels: [{ textContent: 'Boarding pass number' }] })));
	assert.ok(open(input({ type: 'text', name: 'count', labels: [{ textContent: 'Token count' }] })));
	assert.ok(open(input({ type: 'text', name: 'pincode', attrs: { autocomplete: 'postal-code' }, labels: [{ textContent: 'PIN code' }] })));
	assert.ok(open(input({ type: 'text', name: 'pin', attrs: { autocomplete: 'postal-code' } })));
});

test('compounds and more languages count: clientSecret, access_token, secret key, passphrase, hasło, パスワード, 密码, şifre, lösenord, salasana, cvv2, security code, one-time code', () => {
	for (const name of ['clientSecret', 'access_token', 'secret_key', 'passphrase', 'hasło', 'パスワード', '密码', '密碼', 'şifre', 'lösenord', 'salasana', 'cvv2', 'securityCode', 'token', 'secret']) assert.ok(masked(input({ type: 'text', name })), name);
	assert.ok(masked(input({ type: 'text', attrs: { placeholder: 'one-time code' } })));
});

test('the word secret, token or pin in ANY hint counts (label, aria-label, placeholder), as before the narrowing', () => {
	assert.ok(masked(input({ type: 'text', name: 'f1', labels: [{ textContent: 'PIN' }] })));
	assert.ok(masked(input({ type: 'text', name: 'f1', labels: [{ textContent: 'Token' }] })));
	assert.ok(masked(input({ type: 'text', name: 'f1', attrs: { 'aria-label': 'Token' } })));
	assert.ok(masked(input({ type: 'text', name: 'f1', attrs: { placeholder: 'Paste your token' } })));
	assert.ok(masked(input({ type: 'text', name: 'f1', labels: [{ textContent: 'Secret' }] })));
	assert.ok(masked(input({ type: 'text', name: 'f1', labels: [{ textContent: 'Answer to your secret question' }] })));
});

test('and the ordinary cases stay ordinary: Token count/limit, Company secretary, Secretariat, passenger, a postal PIN, a boarding pass in a label, a placeholder or an aria-label', () => {
	for (const f of [
		input({ type: 'text', name: 'f1', labels: [{ textContent: 'Token count' }] }),
		input({ type: 'text', name: 'f1', labels: [{ textContent: 'Token limit' }] }),
		input({ type: 'text', name: 'f1', labels: [{ textContent: 'Company secretary' }] }),
		input({ type: 'text', name: 'f1', labels: [{ textContent: 'Secretariat' }] }),
		input({ type: 'text', name: 'passenger_name' }),
		input({ type: 'text', name: 'f1', attrs: { autocomplete: 'postal-code' }, labels: [{ textContent: 'PIN' }] }),
		input({ type: 'text', name: 'f1', labels: [{ textContent: 'Boarding pass number' }] }),
		input({ type: 'text', name: 'f1', attrs: { placeholder: 'Boarding pass number' } }),
		input({ type: 'text', name: 'f1', attrs: { 'aria-label': 'Boarding pass number' } }),
		input({ type: 'text', name: 'business_name' }),
		input({ type: 'text', name: 'discard_number' })
	]) assert.ok(open(f));
});

test('card numbers, verification codes and social security numbers count', () => {
	for (const name of ['card_number', 'cardNumber', 'ccnum', 'cc-number', 'ssn']) assert.ok(masked(input({ type: 'text', name })), name);
	assert.ok(masked(input({ type: 'text', name: 'x', attrs: { placeholder: 'Verification code', autocomplete: 'off' } })));
	assert.ok(masked(input({ type: 'text', name: 'x', labels: [{ textContent: 'Social security number' }] })));
});
