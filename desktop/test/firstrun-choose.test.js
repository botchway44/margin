'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CATALOG, GB, fits, hasRoom, contextFor, choose, entryById, wantsSummary } = require('../firstrun/choose');

const mac = (ramGb, freeGb, extra = {}) => ({ ramBytes: ramGb * GB, freeDiskBytes: freeGb * GB, ...extra });
const ids = (r) => [r.pick && r.pick.id, r.summary && r.summary.id];

test('the catalog is read from the one shared file', () => {
	assert.ok(CATALOG.length >= 9);
	assert.equal(entryById('summary').role, 'summary');
	assert.equal(entryById('summary').files[0].name, 'gemma-4-E4B-it-Q3_K_S.gguf');
	assert.equal(entryById('xl').files.length, 3);
	assert.equal(entryById('xl').bytes, 32897838496);
});

test('plenty of disk: the ladder by memory, with the summary model from 16 GB', () => {
	const table = [
		[8, ['small', null]],
		[16, ['medium', 'summary']],
		[24, ['medium', 'summary']],
		[32, ['large', 'summary']],
		[36, ['large', 'summary']],
		[48, ['large', 'summary']],
		[64, ['xl', 'summary']],
	];
	for (const [ram, expected] of table) {
		const r = choose(mac(ram, 500));
		assert.deepEqual(ids(r), expected, `${ram} GB`);
		assert.equal(r.reason, 'ok', `${ram} GB`);
		assert.equal(r.summarySkipped, false, `${ram} GB`);
	}
});

test('8 GB never gets the summary model, and says nothing is skipped', () => {
	const r = choose(mac(8, 500));
	assert.equal(r.summary, null);
	assert.equal(r.summarySkipped, false);
	assert.equal(wantsSummary(8 * GB, entryById('small')), false);
	assert.equal(wantsSummary(16 * GB, entryById('small')), false); // the small chat model leaves no room for two
	assert.equal(wantsSummary(16 * GB, entryById('medium')), true);
	assert.equal(wantsSummary(15 * GB, entryById('medium')), false);
});

test('the summary model counts in the disk check', () => {
	// 12B 7.22 GB + summary 3.86 GB + 2 GiB headroom is about 13.2 GB; 12 GiB is 12.9 GB: chat fits, both do not
	const r = choose(mac(16, 12));
	assert.deepEqual(ids(r), ['medium', null]);
	assert.equal(r.summarySkipped, true);
	assert.equal(r.reason, 'ok');
	const both = choose(mac(16, 13));
	assert.deepEqual(ids(both), ['medium', 'summary']);
});

test('low disk: the suggestion shrinks to what has room, reason disk', () => {
	const r = choose(mac(16, 8));
	assert.equal(r.pick.id, 'small');
	assert.equal(r.reason, 'disk');
	assert.equal(r.summary, null); // 16 GB Mac but the chat pick is small
	const big = choose(mac(64, 20));
	assert.equal(big.pick.id, 'large');
	assert.equal(big.reason, 'disk');
});

test('chat-only disk: the pick is kept and the summary is skipped', () => {
	const r = choose(mac(64, 36)); // 32.9 GB + 2 GiB fits in 36 GiB, with the 3.9 GB summary it does not
	assert.deepEqual(ids(r), ['xl', null]);
	assert.equal(r.summarySkipped, true);
	assert.equal(r.reason, 'ok');
});

test('no room: nothing picked, how much to free is for the smallest fitting model', () => {
	const r = choose(mac(16, 3));
	assert.equal(r.pick, null);
	assert.equal(r.reason, 'no-room');
	assert.equal(r.needMore, entryById('small').bytes + 2 * GB - 3 * GB);
});

test('too little memory: 4 GB gives too-small', () => {
	const r = choose(mac(4, 500));
	assert.equal(r.pick, null);
	assert.equal(r.reason, 'too-small');
});

test('Intel Macs are refused whatever the memory and disk', () => {
	const r = choose(mac(64, 500, { arch: 'x64' }));
	assert.equal(r.pick, null);
	assert.equal(r.reason, 'unsupported');
	assert.match(r.message, /Apple silicon/);
	assert.match(r.message, /Intel/);
	assert.equal(choose(mac(16, 500, { arch: 'arm64' })).reason, 'ok');
});

test('bytes already downloaded count toward the room', () => {
	const medium = entryById('medium');
	const r = choose(mac(16, 3, { haveBytes: { medium: medium.bytes } }));
	assert.equal(r.pick.id, 'medium');
	assert.equal(r.summary, null);
	assert.equal(r.reason, 'ok');
});

test('the Qwen3 rows stay in the catalog for screen B but are never the default', () => {
	const alts = CATALOG.filter((e) => e.tier === 'alt').map((e) => e.id);
	assert.deepEqual(alts, ['qwen3-4b', 'qwen3-8b', 'qwen3-14b', 'qwen3-30b']);
	for (const ram of [8, 16, 24, 32, 36, 48, 64]) {
		assert.ok(!choose(mac(ram, 500)).pick.id.startsWith('qwen3'));
	}
});

test('contextFor at 8, 16, 24, 64 GB gives 8192, 16384, 32768, 32768', () => {
	assert.equal(contextFor(8 * GB), 8192);
	assert.equal(contextFor(16 * GB), 16384);
	assert.equal(contextFor(24 * GB), 32768);
	assert.equal(contextFor(64 * GB), 32768);
});

test('fits is true at exactly 0.55 x RAM', () => {
	const ramBytes = 10 * GB;
	assert.ok(fits({ id: 'test', bytes: 0.55 * ramBytes }, ramBytes));
});

test('hasRoom accounts for alreadyHaveBytes', () => {
	const entry = entryById('medium');
	assert.ok(hasRoom(entry, 3 * GB, entry.bytes));
});
