'use strict';
// C-90 step 4: what screens 0, A and B say and offer. The words come from firstrun/copy.js (pure); the page only draws them.
// Checks: no forbidden words anywhere a person can read, ONE decision per screen (A: exactly two buttons; B: each row a label plus one short line),
// and no stubs (a screen's buttons are exactly the machine's allowed actions). Step 5 adds screen C and every failure (below).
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

const item = (over = {}) => ({ ...idle, state: 'downloading', id: 'medium', doneBytes: 1.2e9, totalBytes: 7.2e9, bytesPerSecond: 18e6, secondsLeft: 333, ...over });
const helper = (over = {}) => item({ id: 'summary', doneBytes: 0.9e9, totalBytes: 3.9e9, ...over });
const withHelper = (chat, summary = helper({ state: 'queued', doneBytes: 0 })) => ({ ...item(chat), summary });
const doneChat = (summary = null, over = {}) => ({ ...item({ state: 'done', doneBytes: 7.2e9, ...over }), summary });
const FOREIGN = "Something else is answering on the chat model's port (18123), so Margin did not start the model there.";
// step 5: every progress and failure screen, from the store's own words
const PROGRESS = {
	'progress chat': look({}, mac(), withHelper({})),
	'progress chat alone': look({}, mac(), item()),
	'progress summary': look({}, mac(), doneChat(helper())),
	'paused chat': look({}, mac(), withHelper({ state: 'paused' })),
	'paused summary': look({}, mac(), doneChat(helper({ state: 'paused' }))),
	'checking chat': look({}, mac(), withHelper({ state: 'checking' })),
	'low disk': look({}, mac(), withHelper({ state: 'paused', message: 'Your Mac is almost out of space, so the download is paused.' })),
	'offline': look({}, mac(), item({ state: 'failed', message: 'Margin could not reach the internet connection.' })),
	'line cut': look({}, mac(), item({ state: 'failed', message: 'The download is incomplete: the connection dropped.' })),
	'checksum': look({}, mac(), item({ state: 'failed', message: 'The downloaded file did not match, so it was thrown away.' })),
	'disk failed': look({}, mac(), item({ state: 'failed', message: 'There is not enough free space.' })),
	'other failure': look({}, mac(), item({ state: 'failed', message: 'odd' })),
	'summary failed': look({}, mac(), doneChat(helper({ state: 'failed', message: 'x' }))),
	'summary skipped': look({}, mac(), doneChat(helper({ state: 'skipped' }))),
	starting: look({ modelWaitedSeconds: 12 }, mac(), doneChat()),
	'model failed': look({ modelFailed: true, modelWaitedSeconds: 900, modelTimeoutSeconds: 900 }, mac(), doneChat()),
	'model failed foreign': look({ modelFailed: true, modelReason: FOREIGN }, mac(), doneChat()),
	'model failed foreign 2': look({ modelFailed: true, modelReason: 'port 18123 is held by something that is not the chat model (process 4242), so Margin left it alone' }, mac(), doneChat()),
	ready: look({ modelHealth: 'up' }, mac(), doneChat())
};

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
	...PROGRESS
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

test('no stubs: every button is an action the machine allows, and a screen with nothing to decide shows NO button', () => {
	for (const [name, state] of Object.entries(SCREENS)) {
		const v = view(state);
		const acts = [...v.buttons, ...v.rows].map((b) => b.act);
		for (const a of acts) assert.ok(state.actions.includes(a), `${name}: ${a}`);
	}
	assert.equal(view(SCREENS.preparing).buttons.length + view(SCREENS.preparing).rows.length, 0);
});

const T = (name) => view(SCREENS[name]).title;
const L = (name) => view(SCREENS[name]).lines.map((l) => l.text).join(' ');
const B = (name) => view(SCREENS[name]).buttons.map((b) => b.label);

test('step 5: every screen the machine can reach has its own words (none falls back to the holding line)', () => {
	for (const name of Object.keys(PROGRESS)) {
		assert.notEqual(T(name), 'Setting up your model', name);
		assert.ok(T(name).length > 0, name);
	}
});

test('screen C, downloading: the plan\'s title, bytes, speed, time left, a bar, and Pause + Cancel (summary: Pause + Skip for now)', () => {
	assert.equal(T('progress chat'), 'Step 1 of 2: Downloading Gemma 4 12B');
	assert.equal(L('progress chat'), '1.2 GB of 7.2 GB, 18 MB/s, about 6 minutes left');
	assert.deepEqual(B('progress chat'), ['Pause', 'Cancel']);
	assert.ok(Math.abs(view(SCREENS['progress chat']).bar.value - 1.2 / 7.2) < 1e-6);
	assert.equal(T('progress chat alone'), 'Downloading Gemma 4 12B');
	assert.equal(T('progress summary'), 'Step 2 of 2: Downloading the summary helper');
	assert.deepEqual(B('progress summary'), ['Pause', 'Skip for now']);
});

test('screen C, paused: the plan\'s sentence, Resume first, then Cancel (summary: Skip for now)', () => {
	assert.equal(T('paused chat'), 'Download paused');
	assert.equal(L('paused chat'), '1.2 GB of 7.2 GB saved. It carries on where it stopped.');
	assert.deepEqual(B('paused chat'), ['Resume', 'Cancel']);
	assert.equal(view(SCREENS['paused chat']).buttons[0].primary, true);
	assert.deepEqual(B('paused summary'), ['Resume', 'Skip for now']);
});

test('screen C, checking and starting: the plan\'s words; checking has no button; starting shows the seconds and no button', () => {
	assert.equal(T('checking chat'), 'Checking the download');
	assert.equal(L('checking chat'), 'Making sure the file is complete and unchanged.');
	assert.equal(B('checking chat').length, 0);
	assert.equal(T('starting'), 'Starting the model');
	assert.match(L('starting'), /Loading it into memory\. This can take a minute\./);
	assert.match(L('starting'), /12 seconds/);
	assert.equal(B('starting').length, 0);
	assert.equal(view(SCREENS.starting).dot, 'starting');
});

test('failures: the plan\'s reason and ONE way forward (offline has two), red for the failure sentence', () => {
	assert.match(L('offline'), /Margin can't reach the internet to download the model\./);
	assert.deepEqual(B('offline'), ['Try again', 'Use a model file I already have']);
	assert.equal(L('line cut'), 'The download stopped at 1.2 GB. Nothing is lost.');
	assert.deepEqual(B('line cut'), ['Resume']);
	assert.equal(L('checksum'), 'The downloaded file did not match, so it was thrown away.');
	assert.deepEqual(B('checksum'), ['Download again']);
	assert.match(L('low disk'), /Your Mac ran low on space\. Free up 2 GB, then resume\./);
	assert.deepEqual(B('low disk'), ['Resume', 'Cancel']);
	assert.deepEqual(B('disk failed'), ['Try again']);
	assert.deepEqual(B('other failure'), ['Try again', 'Use a model file I already have']);
	for (const name of ['offline', 'line cut', 'checksum', 'low disk', 'disk failed', 'other failure']) {
		assert.ok(view(SCREENS[name]).lines.some((l) => l.tone === 'danger'), name);
		assert.equal(view(SCREENS[name]).dot, name === 'low disk' ? 'paused' : 'failed', name);
	}
});

test('summary helper failed or skipped: the plan\'s sentence and ONE button, Continue', () => {
	for (const name of ['summary failed', 'summary skipped']) {
		assert.equal(T(name), 'The summary helper did not download');
		assert.equal(L(name), 'Margin will use the chat model for summaries.');
		assert.deepEqual(B(name), ['Continue']);
	}
});

test('the model did not start: the plan\'s sentence and its three ways forward, Try again first', () => {
	assert.equal(T('model failed'), 'The model did not start');
	assert.match(L('model failed'), /Your Mac may be short on memory\./);
	assert.deepEqual(B('model failed'), ['Try again', 'Choose a smaller model', 'Open the log']);
	assert.equal(view(SCREENS['model failed']).buttons[0].primary, true);
});

test('the model did not start because another program holds its place: that reason is drawn in plain words (no port, no process number, no raw error)', () => {
	for (const name of ['model failed foreign', 'model failed foreign 2']) {
		const text = `${T(name)} ${L(name)}`;
		assert.match(text, /Another program on this Mac is using what the model needs/);
		assert.match(text, /left it alone/);
		assert.doesNotMatch(text, /memory/);
		assert.doesNotMatch(text, /\bport\b|18123|4242|process|answering|llama/i);
		assert.ok(view(SCREENS[name]).lines.some((l) => l.tone === 'danger'));
		assert.deepEqual(B(name), ['Try again', 'Choose a smaller model', 'Open the log']);
	}
});

test('ready: a calm line and no button', () => {
	assert.equal(T('ready'), 'Your model is ready');
	assert.equal(B('ready').length, 0);
});

test('Cancel asks once: "Stop and delete ...?" with Delete and Keep downloading, and nothing else', () => {
	const v = view(SCREENS['progress chat'], { confirmCancel: true });
	assert.equal(v.title, 'Stop and delete the 1.2 GB downloaded so far?');
	assert.deepEqual(v.buttons.map((b) => [b.label, b.act]), [['Delete', 'cancel'], ['Keep downloading', 'keep']]);
	assert.equal(v.buttons[0].danger, true);
	assert.equal(view(SCREENS['paused chat'], { confirmCancel: true }).buttons[0].act, 'cancel');
	// Cancel on the first screen is the one that asks; the Delete button itself is not asking again
	assert.equal(view(SCREENS['progress chat']).buttons.find((b) => b.label === 'Cancel').confirm, true);
	assert.notEqual(v.buttons[0].confirm, true);
});

test('sizes below a gigabyte read in megabytes, speed and time are plain', () => {
	const { size, rate, timeLeft } = require('../firstrun/copy');
	assert.equal(size(7219673216), '7.2 GB');
	assert.equal(size(4.2e6), '4 MB');
	assert.equal(size(850e6), '850 MB');
	assert.equal(rate(18e6), '18 MB/s');
	assert.equal(timeLeft(333), 'about 6 minutes left');
	assert.equal(timeLeft(40), 'less than a minute left');
	assert.equal(timeLeft(null), '');
});

test('the one-decision rule: no screen has more than three buttons, and only the model-failed screen has three', () => {
	for (const [name, state] of Object.entries(SCREENS)) {
		const n = view(state).buttons.length;
		assert.ok(n <= 3, name);
		if (n === 3) assert.ok(/model failed/.test(name), name);
	}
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

test('review fix 2: low disk is paused, not failed: a neutral dot with its own label; only real failures are red and say "failed"', () => {
	assert.equal(view(SCREENS['low disk']).dot, 'paused');
	assert.equal(view(SCREENS['low disk']).dotLabel, 'Download paused');
	for (const name of ['offline', 'line cut', 'checksum', 'disk failed', 'other failure']) assert.equal(view(SCREENS[name]).dotLabel, 'The download failed', name);
	for (const name of ['model failed', 'model failed foreign']) assert.equal(view(SCREENS[name]).dotLabel, 'The model did not start', name);
	assert.equal(view(SCREENS.starting).dotLabel, 'Starting');
	assert.equal(view(SCREENS.ready).dotLabel, 'Ready');
	assert.equal(view(SCREENS['progress chat']).dotLabel, '');
});

test('review fix 1: the destructive Delete button has its own testid, never the one Cancel has', () => {
	const v = view(SCREENS['progress chat'], { confirmCancel: true });
	assert.equal(v.buttons[0].testid, 'delete');
	assert.equal(view(SCREENS['progress chat']).buttons.find((b) => b.label === 'Cancel').testid, undefined);
});

test('review fix 4: the bar carries a value a screen reader can say (percent and sizes)', () => {
	assert.equal(view(SCREENS['progress chat']).bar.text, '17 percent, 1.2 GB of 7.2 GB');
});

test('review fix 6a: the raw reason text is NEVER shown on the model-failed screen', () => {
	const raw = 'ECONNRESET at 0xDEADBEEF /Users/someone/secret.log';
	const v = view(look({ modelFailed: true, modelReason: raw }, mac(), doneChat()));
	assert.equal(L_(v), 'Margin could not start it. The log has the details.');
	assert.doesNotMatch(words(v), /ECONNRESET|0xDEADBEEF|secret/);
});

test('review fix 6b: the bar is clamped to 0..100 percent', () => {
	assert.equal(view(look({}, mac(), item({ doneBytes: 9e9, totalBytes: 7.2e9 }))).bar.value, 1);
	assert.equal(view(look({}, mac(), item({ doneBytes: -5, totalBytes: 7.2e9 }))).bar.value, 0);
	assert.equal(view(look({}, mac(), item({ doneBytes: 1e9, totalBytes: 0 }))).bar.value, 0);
});

test('review fix 6c: sizes never round up to "1000 MB" or "1000 KB"', () => {
	const { size } = require('../firstrun/copy');
	assert.equal(size(999.6e6), '1.0 GB');
	assert.equal(size(999.4e6), '999 MB');
	assert.equal(size(999.6e3), '1 MB');
});

function L_(v) { return v.lines.map((l) => l.text).join(' '); }
