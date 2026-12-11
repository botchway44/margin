'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { probe } = require('../firstrun/probe');

const fake = (over = {}) => ({
	totalmem: () => 16 * 1024 ** 3,
	statfs: (dir) => ({ bavail: 1000, bsize: 4096, dir }),
	arch: 'arm64',
	cpus: () => [{ model: 'Apple M2' }],
	existing: (dir) => dir,
	...over,
});

test('probe returns a plain object from injected parts', () => {
	const r = probe('/data/margin', fake());
	assert.deepEqual(r, { ramBytes: 16 * 1024 ** 3, freeDiskBytes: 4096000, arch: 'arm64', chip: 'Apple M2' });
});

test('free disk is measured on the nearest folder that exists', () => {
	const seen = [];
	probe('/data/margin/models', fake({ existing: (d) => '/data', statfs: (d) => { seen.push(d); return { bavail: 1, bsize: 1 }; } }));
	assert.deepEqual(seen, ['/data']);
});

test('a missing cpu list gives an empty chip name, not a crash', () => {
	assert.equal(probe('/x', fake({ cpus: () => [] })).chip, '');
});

test('MARGIN_PROBE is honoured only with MARGIN_TEST=1', () => {
	const env = { MARGIN_PROBE: JSON.stringify({ ramBytes: 8, freeDiskBytes: 9, arch: 'x64', chip: 'Intel' }) };
	assert.equal(probe('/x', fake({ env })).ramBytes, 16 * 1024 ** 3);
	assert.deepEqual(probe('/x', fake({ env: { ...env, MARGIN_TEST: '1' } })), { ramBytes: 8, freeDiskBytes: 9, arch: 'x64', chip: 'Intel' });
});

test('a broken MARGIN_PROBE falls back to the real machine', () => {
	const r = probe('/x', fake({ env: { MARGIN_TEST: '1', MARGIN_PROBE: '{not json' } }));
	assert.equal(r.arch, 'arm64');
});

test('a statfs failure returns the disk as unknown instead of throwing', () => {
	const r = probe('/x', fake({ statfs: () => { throw new Error('EACCES'); } }));
	assert.equal(r.freeDiskBytes, null);
	assert.equal(r.ramBytes, 16 * 1024 ** 3);
});

test('a MARGIN_PROBE without arch does not become Apple silicon', () => {
	const env = { MARGIN_TEST: '1', MARGIN_PROBE: JSON.stringify({ ramBytes: 8, freeDiskBytes: 9, chip: 'x' }) };
	assert.equal(probe('/x', fake({ env })).arch, null);
});
