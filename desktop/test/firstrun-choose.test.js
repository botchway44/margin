'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CATALOG, GB, MARGIN, fits, hasRoom, contextFor, choose, entryById, wantsSummary } = require('../firstrun/choose');

const mac = (ramGb, freeGb, extra = {}) => ({ ramBytes: ramGb * GB, freeDiskBytes: freeGb * GB, arch: 'arm64', ...extra });
const ids = (r) => [r.pick && r.pick.id, r.summary && r.summary.id];

test('the plan example: 12B 7.2 GB + its drafter and vision file 0.4 GB + helper 3.9 GB + 2.0 GB margin = 13.5 GB needed, 3.1 GB free, free up 10.4 GB (the extras are downloaded with the model, so they count)', () => {
	const r = choose({ ramBytes: 24 * GB, freeDiskBytes: 3.1e9, arch: 'arm64' });
	assert.equal(r.reason, 'no-room');
	assert.equal((r.needMore / 1e9).toFixed(1), '10.4');
	assert.equal(((r.needMore + 3.1e9) / 1e9).toFixed(1), '13.5');
});

test('the catalog is read from the one shared file', () => {
	assert.ok(CATALOG.length >= 9);
	assert.equal(entryById('summary').role, 'summary');
	assert.equal(entryById('summary').files[0].name, 'gemma-4-E4B-it-Q3_K_S.gguf');
	assert.equal(entryById('xl').files.length, 3);
	assert.equal(entryById('xl').bytes, 32897838496);
});

test('plenty of disk: the ladder by memory; the summary model from 20 GB (a 16 GB Mac keeps the chat model alone)', () => {
	const table = [
		[8, ['small', null]],
		[16, ['medium', null]],
		[19, ['medium', null]],
		[20, ['medium', 'summary']],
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
	const helper = entryById('summary');
	assert.equal(wantsSummary(8 * GB, entryById('small'), helper), false);
	assert.equal(wantsSummary(24 * GB, entryById('small'), helper), false); // the small chat model leaves no room for two
	assert.equal(wantsSummary(24 * GB, entryById('medium'), helper), true);
	assert.equal(wantsSummary(15 * GB, entryById('medium'), helper), false);
	// a tight Mac (under 20 GB): chat weights + summary weights + 2 GB for the context caches must fit under 55% of memory
	const medium = entryById('medium');
	assert.equal(wantsSummary(16 * GB, medium, helper), false);
	assert.equal(wantsSummary(20 * GB, medium, helper), true); // from 20 GB the GPU memory limit leaves room, as the plan says
});

test('the summary model counts in the disk check', () => {
	// 12B 7.22 GB + summary 3.86 GB + 2 GB margin is 13.08 GB; 12 GiB is 12.9 GB: chat fits, both do not
	const r = choose(mac(24, 12));
	assert.deepEqual(ids(r), ['medium', null]);
	assert.equal(r.summarySkipped, true);
	assert.equal(r.reason, 'ok');
	const both = choose(mac(24, 13));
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

test('no room: nothing picked, how much to free counts the suggested model plus the helper plus the margin', () => {
	const r = choose(mac(24, 3));
	assert.equal(r.pick, null);
	assert.equal(r.reason, 'no-room');
	// what the person would actually download: the suggested 12B plus the helper plus the 2 GB margin
	assert.equal(r.needMore, entryById('medium').downloadBytes + entryById('summary').bytes + 2e9 - 3 * GB);
	// a 16 GB Mac is not offered the helper, so it is not counted
	assert.equal(choose(mac(16, 3)).needMore, entryById('medium').downloadBytes + 2e9 - 3 * GB);
	assert.equal(MARGIN, 2e9);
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

test('15.9 GB gets neither the 12B nor the helper; 16 GB gets the 12B alone; 12 GB and 0 GB', () => {
	assert.deepEqual(ids(choose(mac(15.9, 500))), ['medium', null]);
	assert.deepEqual(ids(choose(mac(16, 500))), ['medium', null]);
	assert.equal(choose(mac(16, 500)).summarySkipped, false); // left out for memory, not for disk: no "skipped for now" line
	assert.deepEqual(ids(choose(mac(12, 500))), ['small', null]);
	assert.equal(choose(mac(0, 500)).reason, 'unreadable');
});

test('the 0.55 limit is exact: just under it does not fit, just over does', () => {
	const m = entryById('medium');
	assert.equal(fits(m, Math.ceil(m.bytes / 0.55)), true);
	assert.equal(fits(m, Math.floor(m.bytes / 0.55) - 1), false);
	// 13.0e9 bytes of RAM: 0.55 x = 7.15 GB (no fit) but 0.56 x = 7.28 GB (fit)
	assert.deepEqual(ids(choose({ ramBytes: 13.0e9, freeDiskBytes: 500e9, arch: 'arm64' })), ['small', null]);
});

test('a memory or disk reading that cannot be trusted refuses instead of guessing', () => {
	const bad = [NaN, undefined, null, -1, Infinity, '16', {}];
	for (const v of bad) {
		const a = choose({ ramBytes: v, freeDiskBytes: 500 * GB, arch: 'arm64' });
		assert.equal(a.reason, 'unreadable', `ram ${String(v)}`);
		assert.equal(a.pick, null);
		assert.equal(a.needMore, 0);
		assert.match(a.message, /could not read/i);
		const b = choose({ ramBytes: 16 * GB, freeDiskBytes: v, arch: 'arm64' });
		assert.equal(b.reason, 'unreadable', `disk ${String(v)}`);
		assert.equal(b.needMore, 0);
	}
	assert.equal(choose({ ramBytes: 16 * GB, arch: 'arm64' }).reason, 'unreadable'); // disk missing
	assert.equal(choose({ ramBytes: 16 * GB, freeDiskBytes: 0, arch: 'arm64' }).reason, 'no-room'); // a full disk is a reading
});

test('an unknown chip is never assumed to be Apple silicon', () => {
	for (const arch of [undefined, null, '', 7]) {
		assert.equal(choose({ ramBytes: 16 * GB, freeDiskBytes: 500 * GB, arch }).reason, 'unreadable', String(arch));
	}
	assert.equal(choose({ ramBytes: 16 * GB, freeDiskBytes: 500 * GB }).reason, 'unreadable');
});

test('bandOf: good up to 55% of memory, tight up to 70% with the cache allowance, too big above (change-model.md 3.4)', () => {
	const { bandOf: fitBand } = require('../firstrun/choose');
	assert.equal(fitBand(0.55 * 16 * GB, 16 * GB), 'good');
	assert.equal(fitBand(0.55 * 16 * GB + 1, 16 * GB), 'tight');
	assert.equal(fitBand(0.7 * 16 * GB - 2e9, 16 * GB), 'tight');
	assert.equal(fitBand(0.7 * 16 * GB - 2e9 + 1, 16 * GB), 'too-big');
	assert.equal(fitBand(32.9e9, 48 * GB), 'tight'); // the maintainer's Qwen4 35B A3B on a 48 GiB Mac stays usable
	assert.equal(fitBand(40e9, 48 * GB), 'too-big');
});
