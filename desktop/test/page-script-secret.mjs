// The secret-field rule of the page script (browser/page_script.js; owner decision 2026-12-16, docs/SECURITY.md), run in REAL Chromium on local fixture pages (no Electron, no network beyond two
// throwaway 127.0.0.1 servers on different ports, so a frame is truly of another origin). ONE rule (`isSecretField`) serves the selection, the marks, a point on a field, the agent's snapshot and its
// `value` action; text made to look like a secret without a field (a contenteditable box, -webkit-text-security) is never read either. Every check has a mutation that turns it red.
// Run: node desktop/test/page-script-secret.mjs   (needs the Playwright Chromium; helpers/launch.mjs launchChromium)
import { launchChromium } from './helpers/launch.mjs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const SRC = fs.readFileSync(path.resolve(import.meta.dirname, '../../browser/page_script.js'), 'utf8');
const PLACEHOLDER = '[password field, value not read]';
const results = [];
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra));

// the fields: name -> why it counts. Each gets a typed value that must never come out.
const SECRETS = {
	eyeToggled: '<input id="eyeToggled" name="Passwort" type="text">', // German, after the "show password" eye turned the type to text
	french: '<input id="french" name="mot de passe" type="text">',
	spanish: '<input id="spanish" name="contraseña" type="text">',
	portuguese: '<input id="portuguese" name="senha" type="text">',
	dutch: '<input id="dutch" name="wachtwoord" type="text">',
	russian: '<input id="russian" name="пароль" type="text">',
	kennwort: '<input id="kennwort" name="Kennwort" type="text">',
	camelPass: '<input id="camelPass" name="userPass" type="text">',
	camelWord: '<input id="camelWord" name="passWord" type="text">',
	pin: '<input id="pin" name="pin" type="text">',
	otp: '<input id="otp" aria-label="Enter your OTP" type="text">',
	secret: '<input id="secret" name="clientSecret" type="text">',
	token: '<input id="token" placeholder="API token" type="text">',
	apiKey: '<input id="apiKey" name="apiKey" type="text">',
	cvv: '<input id="cvv" name="cvv" type="text">',
	plainPassword: '<input id="plainPassword" type="password">',
	autocompleteOnly: '<input id="autocompleteOnly" type="text" autocomplete="current-password">'
};
const MAIN = (frameUrl) => `<!doctype html><html><head><meta charset="utf-8"><title>Sign in</title></head><body style="margin:0;font:16px/24px sans-serif">
<h1 id="h">Sign in</h1><p id="w">Welcome back.</p>
<div id="fields" style="height:480px">${Object.values(SECRETS).join(' ')}</div>
<input id="plain" name="username" type="text">
<div id="fake1" contenteditable="true" style="margin:4px 0">FAKE-EDIT-SECRET</div>
<div id="fake2" style="-webkit-text-security:disc;margin:4px 0">FAKE-DOTS-SECRET</div>
<div id="wrap"><span>Visible words</span><div contenteditable="true">HIDDEN-IN-WRAP</div></div>
<textarea id="ta">TA-INITIAL-TEXT</textarea>
<iframe id="fr" src="${frameUrl}" style="width:300px;height:60px;border:0"></iframe></body></html>`;
const FRAME = '<!doctype html><html><body><input id="fp" type="password"></body></html>';

const serve = async (html) => {
	const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(typeof html === 'function' ? html() : html));

	await new Promise((r) => server.listen(0, '127.0.0.1', r));

	return server;
};

const frameServer = await serve(FRAME);
const frameUrl = `http://127.0.0.1:${frameServer.address().port}/f.html`;
const mainServer = await serve(() => MAIN(frameUrl));
const browser = await launchChromium();

try {
	const page = await browser.newPage({ viewport: { width: 900, height: 900 } });

	await page.goto(`http://127.0.0.1:${mainServer.address().port}/`);
	await page.waitForTimeout(500);

	await page.addScriptTag({ content: `window.__SRC = ${JSON.stringify(SRC)};` });
	const call = (action, arg = null) => page.evaluate(([a, g]) => JSON.parse(new Function(`return (${window.__SRC})`)()(a, g)), [action, arg]);

	// type a value into every secret field (as a person or autofill would) and into the plain one
	await page.evaluate((names) => { for (const id of names) document.getElementById(id).value = `SEC-${id}-VALUE`; document.getElementById('plain').value = 'PLAIN-VISIBLE-VALUE'; }, Object.keys(SECRETS));

	// ---- the agent's snapshot: a secret field says filled or empty, never its value; an ordinary field still shows it (the positive control)
	const snap = await call('snapshot');
	const lines = snap.items.join('\n');

	check('snapshot: an ordinary field still shows its value (positive control)', lines.includes('PLAIN-VISIBLE-VALUE'), lines.slice(0, 300));
	check('snapshot: no secret field\'s value is in it, whatever it is called (every language, camelCase, pin, otp, secret, token, api key, cvv, autocomplete, type password)', !/SEC-[A-Za-z]+-VALUE/.test(lines), lines);
	check('snapshot: a secret field is shown as filled', snap.items.filter((l) => /\(filled\)/.test(l)).length >= Object.keys(SECRETS).length, lines);

	// ---- the `value` action: the same rule
	const refOf = (id) => snap.items.findIndex((l) => l.includes(`name=${id}`)) + 1;

	for (const [id, name] of [['eyeToggled', 'Passwort'], ['camelPass', 'userPass'], ['plainPassword', null]]) {
		const n = name ? refOf(name) : snap.items.findIndex((l) => l.includes('input:password')) + 1;
		const out = await call('value', n);

		check(`value action: ${id} answers the placeholder, never its value (${out})`, out === PLACEHOLDER, String(out));
	}

	check('value action: an ordinary field still answers its value (positive control)', (await call('value', refOf('username'))) === 'PLAIN-VISIBLE-VALUE');

	// ---- the selection with the keyboard in each secret field (the eye already turned its type to text)
	for (const id of Object.keys(SECRETS)) {
		await page.evaluate((i) => { const e = document.getElementById(i); e.focus(); e.select(); }, id);
		const out = await call('selection');

		check(`selection: the keyboard in ${id} gives the placeholder and none of its value`, out.masked === true && out.text === PLACEHOLDER && !JSON.stringify(out).includes('SEC-'), JSON.stringify(out));
	}

	// a Passwort field after the eye toggle: the type flips later, the name still counts
	await page.evaluate(() => { const e = document.getElementById('eyeToggled'); e.type = 'password'; e.type = 'text'; e.focus(); e.select(); });
	check('selection: a field the eye flipped to text and back is still secret', (await call('selection')).masked === true);

	// ---- text made to look like a secret without a field
	await page.evaluate(() => { const e = document.getElementById('fake1'); e.focus(); const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
	const fake1 = await call('selection');

	check('selection: a contenteditable box gives the placeholder, not its words', fake1.masked === true && !JSON.stringify(fake1).includes('FAKE-EDIT'), JSON.stringify(fake1));
	await page.evaluate(() => { document.activeElement.blur(); const r = document.createRange(); r.selectNodeContents(document.getElementById('fake2')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
	const fake2 = await call('selection');

	check('selection: text drawn as dots (-webkit-text-security) gives the placeholder, not its words', fake2.masked === true && !JSON.stringify(fake2).includes('FAKE-DOTS'), JSON.stringify(fake2));
	await page.evaluate(() => { document.activeElement.blur(); const r = document.createRange(); r.selectNodeContents(document.getElementById('w')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
	const para = await call('selection');

	check('selection: an ordinary paragraph is still read (positive control)', para.masked === false && para.text === 'Welcome back.', JSON.stringify(para));
	const ctx = await call('context', { marks: [], origin: 'viewport' });

	check('context: its selection is the page\'s words too', ctx.selection === 'Welcome back.', ctx.selection);

	// ---- marks: a point on a real <input> says the placeholder; words under a box never hold a field, a contenteditable box or dots
	const at = (id) => page.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, id);
	const pt = await at('camelPass');
	const pm = await call('context', { marks: [{ id: 'p', kind: 'point', x: pt.x, y: pt.y }], origin: 'viewport' });

	check('point mark: a point on an input gives the placeholder and its tag, never its value', pm.marks[0].tag === 'input' && pm.marks[0].text === PLACEHOLDER && !JSON.stringify(pm).includes('SEC-'), JSON.stringify(pm.marks[0]));

	for (const id of ['fake1', 'fake2']) {
		const q = await at(id);
		const m = await call('context', { marks: [{ id: 'p', kind: 'point', x: q.x, y: q.y }], origin: 'viewport' });

		check(`point mark: a point on ${id} reads none of its words`, !JSON.stringify(m).includes('FAKE-'), JSON.stringify(m.marks[0]));
	}

	const wrapBox = await page.evaluate(() => { const r = document.getElementById('wrap').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
	const bm = await call('context', { marks: [{ id: 'b', kind: 'box', ...wrapBox }, { id: 'all', kind: 'box', x: 0, y: 0, w: 900, h: 900 }], origin: 'viewport', max: 4000 });
	const allWords = bm.marks.map((m) => m.text).join(' ');

	check('box mark: the visible words come through (positive control)', /Visible words/.test(allWords) && /Welcome back/.test(allWords), allWords.slice(0, 200));
	check('box mark: no field text (textarea), no contenteditable box and no dots text in the words under a box', !/TA-INITIAL|FAKE-|HIDDEN-IN-WRAP/.test(allWords), allWords);
	const wp = await at('wrap');
	const wm = await call('context', { marks: [{ id: 'p', kind: 'point', x: wp.x, y: wp.y }], origin: 'viewport' });

	check('point mark: the words of a block that holds a contenteditable box leave that box out', !JSON.stringify(wm).includes('HIDDEN-IN-WRAP'), JSON.stringify(wm.marks[0]));

	// ---- a field in a frame of ANOTHER origin: the page script cannot look in (the browser forbids it): it answers not masked, throws nothing and holds nothing of the frame.
	// The protection for the right-click items is the browser's own flag (ask.js readSelection, ask.test.js) and Pin and Ask take no selection from a frame at all.
	const frame = page.frames().find((f) => f.url().startsWith(frameUrl));

	await page.evaluate(() => getSelection().removeAllRanges());
	await frame.evaluate(() => { const e = document.getElementById('fp'); e.value = 'FRAME-SECRET'; e.focus(); e.select(); });
	const inFrame = await call('selection');

	check('a frame of another origin: the page script reads nothing of it and does not throw', inFrame.text === '' && !JSON.stringify(inFrame).includes('FRAME-SECRET'), JSON.stringify(inFrame));
} finally {
	await browser.close();
	frameServer.close();
	mainServer.close();
}

const failed = results.filter((r) => !r).length;

console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
