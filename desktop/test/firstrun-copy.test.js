'use strict';
// C-90 step 4: what screens 0, A and B say and offer. The words come from firstrun/copy.js (pure); the page only draws them.
// Checks: no forbidden words anywhere a person can read, ONE decision per screen (A: exactly two buttons; B: each row a label plus one short line),
// and no stubs (a screen's buttons are exactly the machine's allowed actions, and a screen not built yet shows no button at all).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe } = require('../firstrun/machine');
const { view, gb } = require('../firstrun/copy');

const GB = 1024 ** 3;
const FORBIDDEN = /\bbrew\b|\buv\b|\bTerminal\b|\.gguf|llama\.cpp|llama-server|\bhomebrew\b/i;
const mac = (over = {}) => ({ ramBytes: 24 * GB, freeDiskBytes: 212e9, arch: 'arm64', chip: 'Apple M2', ...over });
const idle = { state: 'idle', id: '', doneBytes: 0, totalBytes: 0, bytesPerSecond: 0, secondsLeft: null, message: '', path: null, summary: null, active: '' };
const look = (ui = {}, probe = mac(), store = idle) => describe({ probe, store, ui: { launchResumed: true, ...ui } });
const words = (v) => [v.title, ...v.lines.map((l) => l.text), ...v.buttons.map((b) => b.label), ...v.rows.map((r) => `${r.label} ${r.line}`)].join('\n');

const SCREENS = {
	move: look({ inApplications: false }),
	preparing: look({}, mac(), null),
	suggest: look(),
	'suggest 64 GB': look({}, mac({ ramBytes: 64 * GB })),
	'suggest 8 GB': look({}, mac({ ramBytes: 8 * GB })),
	'suggest chat only': look({}, mac({ freeDiskBytes: 10e9 })),
	choose: look({ view: 'choose' }),
	'choose 64 GB': look({ view: 'choose' }, mac({ ramBytes: 64 * GB })),
	'choose low disk': look({ view: 'choose' }, mac({ freeDiskBytes: 8e9 })),
	unsupported: look({}, mac({ arch: 'x64' })),
	unreadable: look({}, mac({ freeDiskBytes: null })),
	'too small': look({}, mac({ ramBytes: 4 * GB })),
	'no space': look({}, mac({ freeDiskBytes: 3.1e9 })),
	'progress (step 5)': look({}, mac(), { ...idle, state: 'downloading', id: 'medium', doneBytes: 1e9, totalBytes: 7.2e9 }),
	'failed (step 5)': look({}, mac(), { ...idle, state: 'failed', id: 'medium', message: 'no internet connection' })
};

test('every screen: no forbidden word (brew, uv, Terminal, .gguf, llama.cpp) in what a person reads', () => {
	for (const [name, state] of Object.entries(SCREENS)) assert.doesNotMatch(words(view(state)), FORBIDDEN, name);
});

test('the page files hold no forbidden word either (html, css, view code, copy)', () => {
	for (const f of ['firstrun.html', 'firstrun.css', 'firstrun.js', 'copy.js']) {
		const text = fs.readFileSync(path.join(__dirname, '../firstrun', f), 'utf8');
		assert.doesNotMatch(text.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''), FORBIDDEN, f);
	}
});

test('screen A (the suggestion): the plan\'s words and EXACTLY two buttons, Download first', () => {
	const v = view(SCREENS.suggest);
	assert.equal(v.title, 'Margin will set up a model for you');
	assert.equal(v.buttons.length, 2);
	assert.deepEqual(v.buttons.map((b) => b.label), ['Download 11.1 GB', 'Choose another']);
	assert.equal(v.buttons[0].primary, true);
	assert.deepEqual(v.buttons.map((b) => b.act), ['start', 'chooseAnother']);
	assert.equal(v.card.label, 'Gemma 4 12B');
	assert.equal(v.card.line, "7.2 GB, a good fit for this Mac's 24 GB of memory");
	assert.deepEqual(v.lines.map((l) => l.text), ['Plus a 3.9 GB helper that writes chat summaries. 11.1 GB in all; you have 212 GB free.']);
	assert.equal(v.rows.length, 0);
});

test('screen A without the helper says so in one line and still has two buttons', () => {
	for (const name of ['suggest 8 GB', 'suggest chat only']) {
		const v = view(SCREENS[name]);
		assert.equal(v.buttons.length, 2, name);
		assert.ok(v.lines.length <= 1, name);
		assert.match(v.buttons[0].label, /^Download \d+\.\d GB$/, name);
	}
	assert.match(view(SCREENS['suggest chat only']).lines[0].text, /The summary model is skipped for now\./);
});

test('screen B (the list): each row is a label plus ONE short line; the last row is the file picker; Back returns', () => {
	const v = view(SCREENS.choose);
	assert.equal(v.rows.length, 9);
	for (const r of v.rows) {
		assert.ok(r.label && r.line, r.label);
		assert.ok(!/\n/.test(r.line) && r.line.length <= 70, `${r.label}: ${r.line}`);
		assert.ok(!/Can |Cannot/.test(r.line));
	}
	assert.equal(v.rows[v.rows.length - 1].label, 'Use a model file I already have');
	assert.equal(v.rows.filter((r) => r.act === 'pick').length, 8);
	assert.equal(v.rows[v.rows.length - 1].act, 'pickFile');
	assert.deepEqual(v.buttons.map((b) => b.act), ['back']);
	assert.equal(v.lines.length, 0);
});

test('screen B: a row that does not fit says why in its line and is disabled; the file picker stays on', () => {
	const v = view(SCREENS['choose low disk']);
	const off = v.rows.filter((r) => r.disabled);
	assert.ok(off.length >= 3);
	for (const r of off) assert.match(r.line, /Not enough free space|more memory/);
	assert.equal(v.rows[v.rows.length - 1].disabled, false);
	assert.equal(v.rows.find((r) => r.label === 'Gemma 4 E4B').line.startsWith('4.6 GB, '), true);
});

test('screen 0: one button, the plan\'s sentence', () => {
	const v = view(SCREENS.move);
	assert.equal(v.title, 'Move Margin to Applications first.');
	assert.deepEqual(v.buttons.map((b) => [b.label, b.act]), [['Move to Applications', 'moveToApplications']]);
});

test('not enough space: the plan\'s red sentence, the numbers add up, Check again is offered', () => {
	const v = view(SCREENS['no space']);
	assert.match(v.lines.map((l) => l.text).join(' '), /Not enough space\. This needs \d+\.\d GB free and you have 3\.1 GB\. Free up \d+\.\d GB, then press Check again\./);
	assert.equal(v.lines.find((l) => /Not enough space/.test(l.text)).tone, 'danger');
	assert.ok(v.buttons.some((b) => b.act === 'checkAgain'));
	assert.ok(v.buttons.length <= 2);
});

test('unsupported Mac: a reason and no button; unreadable: Check again only; too small: the file picker and Check again', () => {
	assert.equal(view(SCREENS.unsupported).buttons.length, 0);
	assert.match(view(SCREENS.unsupported).lines[0].text, /Apple silicon/);
	assert.deepEqual(view(SCREENS.unreadable).buttons.map((b) => b.act), ['checkAgain']);
	assert.deepEqual(view(SCREENS['too small']).buttons.map((b) => b.act).sort(), ['checkAgain', 'pickFile']);
});

test('no stubs: every button is an action the machine allows, and a screen that is not built yet (steps 5, 6) shows NO button', () => {
	for (const [name, state] of Object.entries(SCREENS)) {
		const v = view(state);
		const acts = [...v.buttons, ...v.rows].map((b) => b.act);
		for (const a of acts) assert.ok(state.actions.includes(a), `${name}: ${a}`);
	}
	for (const name of ['progress (step 5)', 'failed (step 5)', 'preparing']) assert.equal(view(SCREENS[name]).buttons.length + view(SCREENS[name]).rows.length, 0, name);
});

test('sizes: decimal gigabytes with one decimal, a big free disk as a whole number', () => {
	assert.equal(gb(7219673216), '7.2 GB');
	assert.equal(gb(212e9, true), '212 GB');
	assert.equal(gb(3.1e9, true), '3.1 GB');
});

test('every model row has its own true line from the catalog, none a placeholder; no row says "slower"', () => {
	const v = view(SCREENS['choose 64 GB']);
	for (const r of v.rows) assert.doesNotMatch(r.line, /a model Margin can run|slower/, r.label);
	const lines = v.rows.slice(0, 8).map((r) => r.line.replace(/^[\d.]+ GB, /, ''));
	assert.equal(new Set(lines).size, 8, 'each model row line is different');
	assert.match(v.rows.find((r) => r.label === 'Gemma 4 26B A4B').line, /stronger answers, needs more memory/);
});
