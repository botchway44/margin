'use strict';
// C-187: the app starts the chat store itself (model up + store down at open), and brings it back if it dies while the app runs.
// Pure logic with fake clocks and fake start: no store, no model, no port, nothing of the owner's is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServiceKeeper } = require('../store-keeper');

function rig(over = {}) {
	const r = { up: false, state: null, starts: 0, lines: [], gaveUp: 0, t: 0, stopped: false, startImpl: null };
	r.keeper = createServiceKeeper({
		label: over.label ?? 'chat store',
		probe: async () => r.state ?? (r.up ? 'up' : 'down'),
		start: async () => { r.starts++; if (r.startImpl) await r.startImpl(); },
		wanted: () => !r.stopped,
		log: (l) => r.lines.push(l),
		onGiveUp: () => r.gaveUp++,
		now: () => r.t,
		...over
	});
	return r;
}

test('ensure: store down -> started exactly once, with a log line', async () => {
	const r = rig();
	assert.equal(await r.keeper.ensure(), true);
	assert.equal(r.starts, 1);
	assert.ok(r.lines.some((l) => /starting the chat store/i.test(l)));
});

test('ensure: a live store is never started again', async () => {
	const r = rig();
	r.up = true;
	assert.equal(await r.keeper.ensure(), false);
	assert.equal(r.starts, 0);
});

test('ensure: a second call while the first is starting does not start another', async () => {
	const r = rig();
	let release;
	r.startImpl = () => new Promise((res) => { release = res; });
	const a = r.keeper.ensure();
	const b = r.keeper.ensure();
	await new Promise((res) => setTimeout(res, 10));
	release();
	await Promise.all([a, b]);
	assert.equal(r.starts, 1);
});

test('watch: fewer than 3 failed checks never restarts (a slow answer is not a death)', async () => {
	const r = rig();
	await r.keeper.tick(); await r.keeper.tick();
	assert.equal(r.starts, 0);
	r.up = true; await r.keeper.tick(); r.up = false;
	await r.keeper.tick(); await r.keeper.tick();
	assert.equal(r.starts, 0, 'a healthy check resets the count');
});

test('watch: 3 failed checks restart the store once per failure episode', async () => {
	const r = rig();
	for (let i = 0; i < 5; i++) await r.keeper.tick();
	assert.equal(r.starts, 1);
	assert.ok(r.lines.some((l) => /chat store stopped/i.test(l)));
	r.up = true; await r.keeper.tick(); r.up = false; // recovered, then dies again: a new episode
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 2);
});

test('watch: at most 3 restarts per 10 minutes, then it says so once and stops trying', async () => {
	const r = rig();
	for (let n = 0; n < 5; n++) {
		for (let i = 0; i < 3; i++) await r.keeper.tick();
		r.up = true; await r.keeper.tick(); r.up = false; r.t += 60000;
	}
	assert.equal(r.starts, 3);
	assert.equal(r.gaveUp, 1);
	r.t += 11 * 60000; // the window passes: it may try again
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 4);
});

test('watch: a store the person stopped from the control panel is not brought back', async () => {
	const r = rig();
	r.stopped = true;
	for (let i = 0; i < 6; i++) await r.keeper.tick();
	assert.equal(r.starts, 0);
});

test('watch: a failed start is logged and retried in a later episode, never throws', async () => {
	const r = rig();
	r.startImpl = async () => { throw new Error('boom'); };
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 1);
	assert.ok(r.lines.some((l) => /boom/.test(l)));
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 2);
});

test('model: a model that is LOADING (503) or slow (a long generation) is never restarted', async () => {
	const r = rig({ label: 'chat model' });
	r.state = 'alive';
	for (let i = 0; i < 50; i++) await r.keeper.tick();
	assert.equal(r.starts, 0);
});

test('model: killed while running -> restarted once, then bounded', async () => {
	const r = rig({ label: 'chat model' });
	for (let n = 0; n < 5; n++) {
		for (let i = 0; i < 3; i++) await r.keeper.tick();
		r.state = 'alive'; await r.keeper.tick(); r.state = null; r.t += 1000;
	}
	assert.equal(r.starts, 3);
	assert.equal(r.gaveUp, 1);
	assert.ok(r.lines.some((l) => /chat model/.test(l)));
});

test('model: right after a start the keeper waits out the grace period (loading is not dying)', async () => {
	const r = rig({ label: 'chat model', graceMs: 15 * 60 * 1000 });
	await r.keeper.ensure();
	for (let i = 0; i < 10; i++) { r.t += 3000; await r.keeper.tick(); }
	assert.equal(r.starts, 1, 'still down 30s after the start: not started a second time');
	r.t += 16 * 60 * 1000;
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 2, 'down long after the grace: restarted');
});

test('model: something else answers on the port (started outside Margin) -> never a second copy at open', async () => {
	const r = rig({ label: 'chat model' });
	r.state = 'alive';
	assert.equal(await r.keeper.ensure(), false);
	assert.equal(r.starts, 0);
});

test('watch: it dies again right after a good restart, before any healthy check ran: still restarted', async () => {
	const r = rig();
	for (let i = 0; i < 3; i++) await r.keeper.tick();
	assert.equal(r.starts, 1);
	for (let i = 0; i < 3; i++) await r.keeper.tick(); // no tick saw it healthy in between
	assert.equal(r.starts, 2);
});
