'use strict';
// C-333 (change-model S1): "no usable model" leads to a way forward. The Tight fit band, a finished download whose file is gone, "choose again", and the
// startup failure screens' "Choose another model". docs/plans/change-model.md sections 3.4 and 3.7.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CATALOG, GB, TIGHT_WORDS, entryById, fitBand } = require('../firstrun/choose');
const { describe, failureKind } = require('../firstrun/machine');
const { view } = require('../firstrun/copy');
const { needsChooser } = require('../startup');

const mac = (ramGb, over = {}) => ({ ramBytes: ramGb * GB, freeDiskBytes: 500e9, arch: 'arm64', chip: 'Apple M5 Pro', ...over });
const idle = { state: 'idle', id: '', doneBytes: 0, totalBytes: 0, bytesPerSecond: 0, secondsLeft: null, message: '', path: null, summary: null, active: '' };
const look = (probe, ui = {}, store = idle) => describe({ probe, store, ui: { launchResumed: true, ...ui } });
const gone = { ...idle, state: 'failed', id: 'medium', doneBytes: 0, totalBytes: 7.2e9, message: 'The model file is gone. Download it again.' };

test('the fit bands for 8, 16, 32, 48 and 64 GiB: the owner\'s Qwen4 35B on a 48 GiB Mac is Tight, never too big', () => {
	const table = { 8: ['good', 'too-big', 'too-big', 'too-big'], 16: ['good', 'good', 'too-big', 'too-big'], 32: ['good', 'good', 'good', 'too-big'], 48: ['good', 'good', 'good', 'tight'], 64: ['good', 'good', 'good', 'good'] };

	for (const [gib, bands] of Object.entries(table)) {
		assert.deepEqual(['small', 'medium', 'large', 'xl'].map((id) => fitBand(entryById(id), gib * GB)), bands, `${gib} GiB`);
	}
	assert.equal(entryById('xl').bytes, 32897838496);
});

test('the tight words are the owner\'s', () => assert.equal(TIGHT_WORDS, 'Tight: replies may be slow'));

test('48 GiB: the chooser lists Qwen4 as usable with the Tight line; it is never the suggestion', () => {
	const choose = look(mac(48), { view: 'choose' });
	const xl = choose.data.rows.find((r) => r.id === 'xl');

	assert.equal(xl.band, 'tight');
	assert.equal(xl.enabled, true);
	assert.equal(xl.note, 'Tight: replies may be slow');
	assert.equal(look(mac(48)).data.chatId, 'large', 'the suggestion keeps using the 55% rule');
	const row = view(choose).rows.find((r) => r.label === xl.label);

	assert.equal(row.disabled, false);
	assert.equal(row.line, '32.9 GB. Tight: replies may be slow');
	assert.ok(row.line.length <= 70);
});

test('48 GiB: picking Qwen4 goes to the suggestion screen, which says Tight (the card), and Download is offered', () => {
	const picked = look(mac(48), { view: 'suggest', picked: 'xl' });

	assert.equal(picked.screen, 'suggest');
	assert.equal(picked.data.chatId, 'xl');
	assert.equal(picked.data.band, 'tight');
	assert.equal(view(picked).card.line, '32.9 GB. Tight: replies may be slow');
	assert.deepEqual(picked.actions, ['start', 'chooseAnother']);
});

test('32 GiB: Qwen4 is too big, disabled, with the old sentence; it cannot be picked', () => {
	const xl = look(mac(32), { view: 'choose' }).data.rows.find((r) => r.id === 'xl');

	assert.equal(xl.enabled, false);
	assert.equal(xl.note, 'Needs more memory than this Mac has.');
	assert.notEqual(look(mac(32), { view: 'suggest', picked: 'xl' }).data.chatId, 'xl');
});

test('a Tight model with no room on disk is still refused for the disk', () => {
	const xl = look(mac(48, { freeDiskBytes: 20e9 }), { view: 'choose' }).data.rows.find((r) => r.id === 'xl');

	assert.equal(xl.enabled, false);
	assert.equal(xl.note, 'Not enough free space for this one.');
});

test('a finished download whose file is gone: its own failure, with two ways forward', () => {
	const r = look(mac(24), {}, gone);

	assert.equal(failureKind(gone.message), 'gone');
	assert.equal(r.screen, 'failed');
	assert.deepEqual(r.actions, ['start', 'chooseAnother']);
	const v = view(r);

	assert.equal(v.title, 'The model file is gone');
	assert.deepEqual(v.buttons.map((b) => b.label), ['Download again', 'Choose another model']);
	assert.deepEqual(v.buttons.map((b) => b.act), r.actions);
	assert.equal(v.buttons[0].primary, true);
});

test('"Choose another model" after the file is gone opens the list, then a suggestion for the one picked; Back returns', () => {
	const list = look(mac(24), { view: 'choose' }, gone);

	assert.equal(list.screen, 'choose');
	assert.ok(list.actions.includes('back'));
	const picked = look(mac(24), { view: 'suggest', picked: 'small' }, gone);

	assert.equal(picked.screen, 'suggest');
	assert.equal(picked.data.chatId, 'small');
	assert.equal(look(mac(24), { view: 'suggest', picked: null }, gone).screen, 'failed', 'Back lands on the failure again');
});

test('every failure screen has a way to choose another model, none ends with only Try again', () => {
	const model = look(mac(24), { modelFailed: true }, { ...idle, state: 'done', id: 'medium', doneBytes: 7.2e9, totalBytes: 7.2e9, summary: null });

	assert.equal(model.screen, 'model-failed');
	assert.ok(model.actions.includes('chooseSmaller'));
	assert.ok(view(model).buttons.some((b) => b.act === 'chooseSmaller'));
	assert.ok(view(look(mac(24), {}, gone)).buttons.some((b) => b.act === 'chooseAnother'));
});

test('the store says there is no model: the app goes to the chooser', () => {
	assert.equal(needsChooser({ state: 'no-model', words: 'x' }), true);
	assert.equal(needsChooser({ state: 'missing-file', words: 'x' }), true);

	for (const state of ['ok', 'loading', 'failing', 'down']) assert.equal(needsChooser({ state }), false, state);
	assert.equal(needsChooser(null), false);
	assert.equal(needsChooser('no-model'), false);
});

test('the starting page: Choose another model sits on the failure view, and on the status view only once hidden=false is set', () => {
	const html = fs.readFileSync(path.join(__dirname, '..', 'starting.html'), 'utf8');

	assert.match(html, /<a class="btn" id="failed-choose" data-testid="failed-choose-model" href="margin:\/\/choose">Choose another model<\/a>/);
	assert.match(html, /<div class="buttons" id="status-actions" hidden>/);
	assert.match(html, /data-testid="status-choose-model" href="margin:\/\/choose"/);
	assert.equal(CATALOG.some((e) => e.role === 'chat'), true);
});

test('main.js: the chooser opens only for the chat page, with a fixed list of reasons, and the link is handled like Try again', () => {
	const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
	const preload = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');

	// the handler answers the chat page only (checked first), knows exactly two actions, and refuses everything else
	assert.match(main, /ipcMain\.handle\('desktop:models', async \(event, action, args\) => \{\n\tif \(!fromChat\(event\)\) return \{ ok: false, error: 'not allowed' \};/);
	assert.match(main, /if \(action === 'gaveUp'\) return/);
	assert.match(main, /if \(action !== 'openChooser'\) return \{ ok: false, error: 'not allowed' \};/);
	assert.match(main, /const CHOOSER_REASONS = \['no-model', 'missing-file', 'down'\]/);
	assert.match(main, /url === 'margin:\/\/choose'/);
	assert.match(preload, /models: \{ openChooser: \(args\) => ipcRenderer\.invoke\('desktop:models', 'openChooser', args\), gaveUp: \(\) => ipcRenderer\.invoke\('desktop:models', 'gaveUp'\) \}/);
});
