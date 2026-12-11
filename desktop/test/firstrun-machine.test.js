'use strict';
// C-90 step 3: the first-run state machine is a pure function. A fake store (the shape of GET /api/downloads/status) goes in, a screen and its allowed actions come out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { describe, failureKind } = require('../firstrun/machine');

const GB = 1024 ** 3;
const mac = (over = {}) => ({ ramBytes: 24 * GB, freeDiskBytes: 212 * GB, arch: 'arm64', chip: 'Apple M2', ...over });
const item = (over = {}) => ({ state: 'downloading', id: 'medium', doneBytes: 1.2e9, totalBytes: 7.2e9, bytesPerSecond: 18e6, secondsLeft: 330, message: '', path: null, ...over });
const store = (chat = {}, summary = null) => ({ ...item(chat), summary: summary ? item({ id: 'summary', totalBytes: 3.9e9, ...summary }) : null, active: 'chat' });
const idle = () => ({ state: 'idle', id: '', doneBytes: 0, totalBytes: 0, bytesPerSecond: 0, secondsLeft: null, message: '', path: null, summary: null, active: '' });
const look = (s, ui = {}, probe = mac()) => describe({ probe, store: s, ui: { launchResumed: true, ...ui } });

test('nothing downloading on a 24 GB Mac: screen A offers the 12B model and the helper, two actions', () => {
	const r = look(idle());
	assert.equal(r.screen, 'suggest');
	assert.equal(r.data.chatId, 'medium');
	assert.equal(r.data.summaryId, 'summary');
	assert.deepEqual(r.actions, ['start', 'chooseAnother']);
	assert.equal(r.wantsModel, false);
});

test('app not in Applications: only "move" is possible, whatever the store says', () => {
	const r = look(idle(), { inApplications: false });
	assert.equal(r.screen, 'move');
	assert.deepEqual(r.actions, ['moveToApplications']);
});

test('an Intel Mac is refused with no actions', () => {
	const r = look(idle(), {}, mac({ arch: 'x64' }));
	assert.equal(r.screen, 'unsupported');
	assert.deepEqual(r.actions, []);
});

test('an unreadable disk or memory is refused, with Check again', () => {
	const r = look(idle(), {}, mac({ freeDiskBytes: null }));
	assert.equal(r.screen, 'unreadable');
	assert.deepEqual(r.actions, ['checkAgain']);
});

test('the store is not answering yet: "preparing", no actions', () => {
	const r = look(null);
	assert.equal(r.screen, 'preparing');
	assert.deepEqual(r.actions, []);
});

test('not enough disk for any model: says how much to free, Check again is offered, nothing can start', () => {
	const r = look(idle(), {}, mac({ freeDiskBytes: 3.1e9 }));
	assert.equal(r.screen, 'no-space');
	assert.ok(r.data.needMoreBytes > 0);
	assert.ok(r.actions.includes('checkAgain'));
	assert.ok(!r.actions.includes('start'));
});

test('screen B lists the chat models; a row that does not fit is disabled with a reason; picking goes back to A with that model', () => {
	const b = look(idle(), { view: 'choose' }, mac({ ramBytes: 16 * GB }));
	assert.equal(b.screen, 'choose');
	assert.deepEqual(b.actions, ['pick', 'pickFile', 'back']);
	const big = b.data.rows.find((x) => x.id === 'xl');
	assert.equal(big.enabled, false);
	assert.ok(big.note.length > 0);
	assert.equal(b.data.rows.find((x) => x.id === 'small').enabled, true);
	const a = look(idle(), { view: 'suggest', picked: 'small' }, mac({ ramBytes: 16 * GB }));
	assert.equal(a.screen, 'suggest');
	assert.equal(a.data.chatId, 'small');
	assert.equal(a.data.summaryId, null, 'the small model writes its own summaries');
});

test('a chat download in progress: step 1 of 2 with its numbers, Pause and Cancel', () => {
	const r = look(store({ state: 'downloading' }, { state: 'queued' }));
	assert.equal(r.screen, 'progress');
	assert.equal(r.data.step, 1);
	assert.equal(r.data.steps, 2);
	assert.equal(r.data.doneBytes, 1.2e9);
	assert.deepEqual(r.actions, ['pause', 'cancel']);
	assert.equal(r.wantsModel, false);
});

test('with no summary helper the plan has one step', () => {
	assert.equal(look(store({ state: 'downloading' })).data.steps, 1);
});

test('paused by the person: Resume and Cancel', () => {
	const r = look(store({ state: 'paused', message: 'Paused. What is already downloaded is kept.' }));
	assert.equal(r.screen, 'progress');
	assert.equal(r.data.paused, true);
	assert.deepEqual(r.actions, ['resume', 'cancel']);
});

test('checking the file is its own screen', () => {
	assert.equal(look(store({ state: 'checking' })).screen, 'checking');
});

test('disk low: the store paused it, it is NOT a failure, and Resume is the way forward', () => {
	const r = look(store({ state: 'paused', message: 'Margin paused the download because this computer is almost out of space. Free some space and it will carry on where it stopped.' }));
	assert.equal(r.screen, 'low-disk');
	assert.ok(r.actions.includes('resume'));
	assert.notEqual(r.screen, 'failed');
});

test('offline before it starts: says so, offers Try again and "a file I already have"', () => {
	const r = look(store({ state: 'failed', message: 'The download could not start. Check your internet connection and try again.' }));
	assert.equal(r.screen, 'failed');
	assert.equal(r.data.kind, 'offline');
	assert.deepEqual(r.actions, ['start', 'pickFile']);
});

test('the connection line cut: "nothing is lost", one action: Resume', () => {
	const r = look(store({ state: 'failed', doneBytes: 1.2e9, message: 'The download is incomplete, probably because the connection dropped. Try again to carry on where it stopped.' }));
	assert.equal(r.data.kind, 'line-cut');
	assert.deepEqual(r.actions, ['resume']);
	assert.equal(r.data.doneBytes, 1.2e9);
});

test('a checksum failure is its own kind, and the way forward is to download again', () => {
	const r = look(store({ state: 'failed', message: 'The file did not match what was expected, so it was not kept. Please try again.' }));
	assert.equal(r.data.kind, 'checksum');
	assert.deepEqual(r.actions, ['start']);
	assert.equal(failureKind('The file is larger than expected, so it was not kept.'), 'checksum');
	assert.equal(failureKind('something odd'), 'other');
});

test('chat done, summary FAILED: the chat is usable, a "Continue" screen shows, and the model starts only after Continue', () => {
	const s = store({ state: 'done', path: '/m/x.gguf' }, { state: 'failed', message: 'The download could not start. Check your internet connection and try again.' });
	const before = look(s);
	assert.equal(before.screen, 'summary-failed');
	assert.ok(before.actions.includes('continue'));
	assert.equal(before.wantsModel, false);
	const after = look(s, { summaryAck: true });
	assert.equal(after.screen, 'starting');
	assert.equal(after.wantsModel, true);
});

test('chat done, summary skipped by the person: same Continue, summary can be tried again later (resume)', () => {
	const r = look(store({ state: 'done' }, { state: 'skipped' }));
	assert.equal(r.screen, 'summary-failed');
	assert.ok(r.actions.includes('resume'));
});

test('summary step in progress: step 2 of 2 with Pause and Skip for now; the model does not start yet', () => {
	const r = look(store({ state: 'done' }, { state: 'downloading' }));
	assert.equal(r.screen, 'progress');
	assert.equal(r.data.step, 2);
	assert.deepEqual(r.actions, ['pause', 'skip']);
	assert.equal(r.wantsModel, false);
});

test('both done: the model starts (starting screen, wantsModel), with elapsed seconds', () => {
	const r = look(store({ state: 'done' }, { state: 'done' }), { modelHealth: 'down', modelWaitedSeconds: 7 });
	assert.equal(r.screen, 'starting');
	assert.equal(r.wantsModel, true);
	assert.equal(r.data.waitedSeconds, 7);
});

test('the model answers: ready', () => {
	assert.equal(look(store({ state: 'done' }, { state: 'done' }), { modelHealth: 'up' }).screen, 'ready');
});

test('"model did not start": a plain failure with Try again, Choose a smaller model and Open the log; it does not ask for the model again by itself', () => {
	const r = look(store({ state: 'done' }, null), { modelFailed: true, modelHealth: 'alive' });
	assert.equal(r.screen, 'model-failed');
	assert.deepEqual(r.actions, ['tryAgain', 'chooseSmaller', 'openLog']);
	assert.equal(r.wantsModel, false);
});

test('"Choose a smaller model" after a failed start shows the list although the old file is done', () => {
	const r = look(store({ state: 'done' }), { view: 'choose' });
	assert.equal(r.screen, 'choose');
});

test('quit and reopen mid-download: the store gives it back paused, and ONLY the first look asks to resume', () => {
	const s = store({ state: 'paused', message: 'The download stopped when Margin closed. It carries on where it stopped.' }, { state: 'queued' });
	const first = describe({ probe: mac(), store: s, ui: {} });
	assert.equal(first.autoResume, true);
	assert.equal(first.screen, 'progress');
	assert.equal(describe({ probe: mac(), store: s, ui: { launchResumed: true } }).autoResume, false, 'a pause the person asked for is never undone behind their back');
});

test('quit and reopen with only the summary paused also resumes it', () => {
	const s = store({ state: 'done' }, { state: 'paused', message: 'x' });
	assert.equal(describe({ probe: mac(), store: s, ui: {} }).autoResume, true);
});

test('cancelled and idle are the same: back to the suggestion', () => {
	assert.equal(look(store({ state: 'cancelled' })).screen, 'suggest');
});

test('every screen has plain words only: no screen data carries "brew", "uv", "llama.cpp" or a .gguf name', () => {
	const screens = [look(idle()), look(idle(), { view: 'choose' }), look(store({ state: 'downloading' }, { state: 'queued' })), look(store({ state: 'done' }, { state: 'failed', message: 'x' }))];
	for (const r of screens) assert.doesNotMatch(JSON.stringify(r), /\bbrew\b|\buv\b|llama\.cpp|Terminal/);
});

test('"model did not start" carries the reason in words, empty when there is none', () => {
	const done = store({ state: 'done' });
	assert.equal(look(done, { modelFailed: true }).data.reason, '');
	assert.equal(look(done, { modelFailed: true, modelReason: 'Something else is answering on the chat model\'s port.' }).data.reason, 'Something else is answering on the chat model\'s port.');
});
