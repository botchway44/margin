'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CATALOG, GB, fits, hasRoom, contextFor, choose } = require('../firstrun/choose');

test('8 GB RAM picks small (4.4 GB limit)', () => {
	const { pick, reason } = choose({ ramBytes: 8 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick.id, 'small');
	assert.equal(reason, 'ok');
});

test('16 GB RAM picks large (8.8 GB limit, large is 9.0 GB so it FITS)', () => {
	const { pick, reason } = choose({ ramBytes: 16 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick.id, 'large');
	assert.equal(reason, 'ok');
});

test('24 GB RAM picks large (13.2 GB limit, large is 9.0 GB so it fits)', () => {
	const { pick, reason } = choose({ ramBytes: 24 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick.id, 'large');
	assert.equal(reason, 'ok');
});

test('36 GB RAM picks xl (19.8 GB limit, xl is 18.56 GB so it fits)', () => {
	const { pick, reason } = choose({ ramBytes: 36 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick.id, 'xl');
	assert.equal(reason, 'ok');
});

test('64 GB RAM picks xl', () => {
	const { pick, reason } = choose({ ramBytes: 64 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick.id, 'xl');
	assert.equal(reason, 'ok');
});

test('4 GB RAM gives reason too-small and pick null (2.2 GB limit, small does not fit)', () => {
	const { pick, reason } = choose({ ramBytes: 4 * GB, freeDiskBytes: 100 * GB });
	assert.equal(pick, null);
	assert.equal(reason, 'too-small');
});

test('16 GB RAM with 4 GB free disk: no-room, needMore > 0', () => {
	const { pick, reason, needMore } = choose({ ramBytes: 16 * GB, freeDiskBytes: 4 * GB });
	assert.equal(pick, null);
	assert.equal(reason, 'no-room');
	assert.ok(needMore > 0);
	const small = CATALOG[0];
	assert.equal(needMore, small.bytes + 2 * GB - 4 * GB);
});

test('16 GB RAM with 6 GB free disk: medium needs 7.0 GB so no room, small has room -> pick small, reason disk', () => {
	const { pick, reason } = choose({ ramBytes: 16 * GB, freeDiskBytes: 6 * GB });
	assert.equal(pick.id, 'small');
	assert.equal(reason, 'disk');
});

test('haveBytes { medium: 5027783488 } with 3 GB free disk -> medium has room, reason disk (large fits memory but has no room)', () => {
	const { pick, reason } = choose({
		ramBytes: 16 * GB,
		freeDiskBytes: 3 * GB,
		haveBytes: { medium: 5027783488 }
	});
	assert.equal(pick.id, 'medium');
	assert.equal(reason, 'disk');
});

test('contextFor at 8, 16, 24, 64 GB gives 8192, 16384, 32768, 32768', () => {
	assert.equal(contextFor(8 * GB), 8192);
	assert.equal(contextFor(16 * GB), 16384);
	assert.equal(contextFor(24 * GB), 32768);
	assert.equal(contextFor(64 * GB), 32768);
});

test('fits is true at exactly 0.55 x RAM', () => {
	const ramBytes = 10 * GB;
	const limit = 0.55 * ramBytes;
	const entry = { id: 'test', bytes: limit };
	assert.ok(fits(entry, ramBytes));
});

test('hasRoom accounts for alreadyHaveBytes', () => {
	const entry = CATALOG[1]; // medium
	const freeDiskBytes = 3 * GB;
	const alreadyHaveBytes = entry.bytes;
	assert.ok(hasRoom(entry, freeDiskBytes, alreadyHaveBytes));
});