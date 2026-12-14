'use strict';
// C-333 (Opus review of S1): "The chat model will not start" + "Set up a model" is the DESKTOP WATCHDOG's word, never the store's retry countdown.
// A model the person stopped on purpose (Systems > Chat model > Stop) stays down for minutes and must never produce it. The real keeper and the real
// services controller (partWanted/stoppedByPerson) run here; only the clock and the probe are fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServiceKeeper, watchdogGaveUp } = require('../store-keeper');
const { createServicesController } = require('../services/controller');

function world() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaveup-'));
	const w = { t: 0, probeAnswer: 'down', starts: 0 };

	w.services = createServicesController({ runSh: '/nonexistent', logDir: dir, uiUrl: 'http://127.0.0.1:1', storeUrl: 'http://127.0.0.1:1', configFile: path.join(dir, 'server.env') });
	w.keeper = createServiceKeeper({ label: 'chat model', probe: async () => w.probeAnswer, start: async () => { w.starts++; }, wanted: () => w.services.partWanted('model'), log: () => {}, now: () => w.t, graceMs: 0 });
	w.answer = () => watchdogGaveUp({ keeper: w.keeper, wanted: () => w.services.partWanted('model') });
	/** ten minutes of watchdog ticks, 3 s apart */
	w.minutes = async (n) => { for (let i = 0; i < (n * 60) / 3; i++) { w.t += 3000; await w.keeper.tick(); } };

	return w;
}

test('a model the watchdog gave up on, that the person wants running, is "gave up"', async () => {
	const w = world();

	await w.minutes(10);
	assert.equal(w.keeper.gaveUp(), true, 'the keeper restarted it 3 times and stopped');
	assert.equal(w.answer(), true);
});

test('a model the person stopped on purpose is never "gave up", even after ten minutes (positive control: it is down the whole time)', async () => {
	const w = world();

	await w.services.run('stop', { name: 'model' }).catch(() => {}); // nothing listens on the fake port: the stop may be refused, the wish is recorded either way
	await w.minutes(10);
	assert.equal(w.starts, 0, 'the watchdog left it alone');
	assert.equal(w.keeper.gaveUp(), false);
	assert.equal(w.answer(), false);
	await w.minutes(10);
	assert.equal(w.answer(), false);
});

test('a model that stopped, then gave up, then was stopped by the person says false (the notice goes away)', async () => {
	const w = world();

	await w.minutes(10);
	assert.equal(w.answer(), true);
	await w.services.run('stop', { name: 'model' }).catch(() => {});
	assert.equal(w.answer(), false);
});

test('a model that is loading or slow (alive but not answering ok) is never "gave up"', async () => {
	const w = world();

	w.probeAnswer = 'alive';
	await w.minutes(10);
	assert.equal(w.answer(), false);
});

test('a model that comes back clears it, and the app quitting never says it', async () => {
	const w = world();

	await w.minutes(10);
	assert.equal(w.answer(), true);
	w.probeAnswer = 'up';
	await w.keeper.tick();
	assert.equal(w.answer(), false);
	w.probeAnswer = 'down';
	await w.minutes(10);
	assert.equal(watchdogGaveUp({ keeper: w.keeper, wanted: () => true, quitting: true }), false);
	assert.equal(watchdogGaveUp({ keeper: null, wanted: () => true }), false);
});

test('at the REAL model grace (MODEL_GRACE_MS) a model that keeps dying is given up on inside 10 minutes (the old 15 minute grace made this impossible)', async () => {
	const { MODEL_GRACE_MS, WINDOW_MS } = require('../store-keeper');
	const state = { t: 0, starts: 0 };
	const keeper = createServiceKeeper({ label: 'chat model', probe: async () => 'down', start: async () => { state.starts++; }, wanted: () => true, log: () => {}, now: () => state.t, graceMs: MODEL_GRACE_MS });

	assert.ok(MODEL_GRACE_MS * 3 < WINDOW_MS, 'three starts, each followed by its grace, fit in the window');
	for (let i = 0; i < (WINDOW_MS / 3000); i++) { state.t += 3000; await keeper.tick(); }
	assert.equal(state.starts, 3, 'restarted three times in ten minutes');
	assert.equal(keeper.gaveUp(), true, 'and then gave up');
	// the same keeper with the old 15 minute grace never would: the test fails for the right reason
	const slow = { t: 0 };
	const old = createServiceKeeper({ label: 'chat model', probe: async () => 'down', start: async () => {}, wanted: () => true, log: () => {}, now: () => slow.t, graceMs: 15 * 60 * 1000 });

	await old.ensure();
	for (let i = 0; i < (WINDOW_MS / 3000); i++) { slow.t += 3000; await old.tick(); }
	assert.equal(old.gaveUp(), false, 'positive control: with a 15 minute grace it never gives up');
});
