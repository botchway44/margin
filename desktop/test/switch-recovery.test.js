'use strict';
// C-333 S4: what the app does at start when a model change was left pending (services/switch-recovery.js, wired in main.js startUp).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { recoverAtStart } = require('../services/switch-recovery');

const base = (over = {}) => ({ pendingOnDisk: () => true, storeUp: async () => true, ensureStore: async () => {}, isPaired: () => true, run: async () => ({ ok: true, pending: true, committed: true }), sleep: async () => {}, ...over });

test('nothing pending: nothing is said and the store is not started early', async () => {
	let started = false;

	assert.equal(await recoverAtStart(base({ pendingOnDisk: () => false, ensureStore: async () => { started = true; } })), null);
	assert.equal(started, false);
});

test('a pending change that was finished or undone: nothing to say, the chat may open', async () => {
	assert.equal(await recoverAtStart(base()), null);
	assert.equal(await recoverAtStart(base({ run: async () => ({ ok: true, pending: true, committed: false }) })), null);
});

test('a pending change that could NOT be settled: the failed view is asked for, with what to do (the chat must not open on top of it)', async () => {
	const out = await recoverAtStart(base({ run: async () => ({ ok: false, pending: true, rolledBack: false, error: 'Margin could not put Old model back.' }) }));

	assert.equal(out.title, 'The model change is not finished');
	assert.match(out.detail, /could not put Old model back\. Close Margin and open it again/);
});

test('a recovery that throws is also a failed view, never the chat', async () => {
	const out = await recoverAtStart(base({ run: async () => { throw new Error('boom'); } }));

	assert.match(out.detail, /Close Margin and open it again/);
});

test('not paired with the store: the pairing is waited for at most pairWaitMs, then the rollback window is SHORT', async () => {
	const calls = [];
	let slept = 0;

	await recoverAtStart(base({ isPaired: () => false, sleep: async (ms) => { slept += ms; }, pairWaitMs: 1000, unpairedWindowMs: 5000, run: async (action, args) => { calls.push([action, args]); return { ok: false, pending: true, error: 'x' }; } }));
	assert.equal(slept, 1000);
	assert.deepEqual(calls, [['recover-switch', { rollbackWindowMs: 5000 }]]);
});

test('paired: the normal window (no override)', async () => {
	const calls = [];

	await recoverAtStart(base({ run: async (action, args) => { calls.push(args); return { ok: true, pending: true, committed: true }; } }));
	assert.deepEqual(calls, [{}]);
});

test('main.js shows the failed view instead of the chat when the recovery could not settle', () => {
	const main = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');

	assert.match(main, /const unfinished = await recoverSwitch\(\);\s*\n\s*if \(unfinished\) \{ await showFailedView\(unfinished\.title, unfinished\.detail, \{ chooser: false \}\); return; \}/);
	assert.match(main, /failed: \(title, detail, options\) => void showFailedView\(title, detail, options\)/);
});
