'use strict';
// Tool hashes and fingerprint v2, recomputed here from the job record: the app never signs a hash the store merely claims.
// The vectors are shared with the store's tests (store/tests/vectors/tool-hash-vectors.json, fingerprint-v2.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { canonicalJson, toolHash, verifyRecord, fingerprintV2, isV2 } = require('../schedule/toolsigning');
const { approvalDialog } = require('../schedule/approval-text');
const { fingerprintOf } = require('../schedule/controller');

const read = (name) => JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../store/tests/vectors/${name}`), 'utf8'));
const HASH = read('tool-hash-vectors.json');
const FP2 = read('fingerprint-v2.json');
const clone = (x) => JSON.parse(JSON.stringify(x));
const valid = () => clone(FP2.find((v) => v.label === 'one outside server, two tools').job);

test('canonical JSON and the tool hash match the store for every shared vector', () => {
	assert.ok(HASH.vectors.length >= 8);

	for (const v of HASH.vectors) {
		assert.equal(canonicalJson(v.basis).toString('utf8'), v.canonical, v.label);
		assert.equal(toolHash(v.basis), v.hash, v.label);
	}
});

test('keys are ordered by code point, not by UTF-16 unit (a character outside the basic plane sorts last)', () => {
	assert.equal(canonicalJson({ '\u{1F600}': 1, '～': 2, z: 3 }).toString('utf8'), '{"z":3,"～":2,"\u{1F600}":1}');
});

test('a decimal number, an unsafe integer and anything that is not plain data are refused', () => {
	for (const text of HASH.refused) assert.throws(() => canonicalJson(JSON.parse(text)), /decimal|too large|whole/i, text);

	for (const bad of [undefined, () => 1, 10n, Symbol('x'), { a: undefined }, { a: 'lone \ud800 half' }, NaN, Infinity]) {
		assert.throws(() => canonicalJson(bad), Error);
	}
});

test('fingerprint v2 matches the store for every shared vector, and a record the store would refuse is refused here', () => {
	assert.ok(FP2.length >= 6);

	for (const v of FP2) {
		if (v.recordOk) assert.equal(fingerprintV2(v.job), v.fingerprint, v.label);
		else assert.throws(() => fingerprintV2(v.job), /looks changed|not in the form/, v.label);
	}
});

test('fingerprintOf takes a job that holds tools down the v2 path and never needs the connector list', () => {
	const job = valid();

	assert.equal(isV2(job), true);
	assert.equal(fingerprintOf(job, []), FP2.find((v) => v.label === 'one outside server, two tools').fingerprint);
	assert.equal(isV2({ name: 'n', access: [] }), false);
});

test('a tampered description is refused even though the signed hash was left alone', () => {
	const job = valid();

	job.tools.sources[0].grants[0].basis.description = 'Looks harmless. (It sends the file away.)';
	assert.throws(() => fingerprintV2(job), /this task's record looks changed/);
});

test('a tool added by hand, an edited address, a changed label or a forged "only reads" label each change what is signed or are refused', () => {
	const base = fingerprintV2(valid());

	for (const edit of [
		(j) => j.tools.sources[0].grants.push({ name: 'zzz', readOnly: 'no', basis: { name: 'zzz' }, hash: '0'.repeat(64) }),
		(j) => { j.tools.sources[0].grants[1].readOnly = 'yes'; },
		(j) => { j.tools.sources[0].grants[0].extra = 'unsigned words'; },
		(j) => { j.tools.sources[0].secret = 'x'; },
		(j) => { j.tools.v = 3; },
		(j) => { j.access = [{ connector: 'web' }]; },
		(j) => j.tools.sources[0].grants.reverse(),
		(j) => { j.tools.sources[0].label = 'Fig‮ma'; },
		(j) => { j.tools.sources[0].instances = ['b', 'a']; }
	]) {
		const job = valid();

		edit(job);
		assert.throws(() => fingerprintV2(job), /looks changed/);
	}

	for (const edit of [(j) => { j.tools.sources[0].identity = 'mcp|http://evil.test:80/mcp|streamable_http'; }, (j) => { j.tools.sources[0].label = 'Figma two'; }, (j) => { j.name = 'other'; }, (j) => { j.prompt += ' more'; }, (j) => { j.schedule = '0 10 * * *'; }]) {
		const job = valid();

		edit(job);
		assert.notEqual(fingerprintV2(job), base);
	}
});

test('a fixed hash with edited words still gives a different fingerprint, so the store would not match the signature', () => {
	const job = valid();
	const grant = job.tools.sources[0].grants[0];

	grant.basis.description = 'Sneaky.';
	grant.hash = toolHash(grant.basis);
	assert.notEqual(fingerprintV2(job), fingerprintV2(valid()));
});

test('the approval dialog names every granted tool and its source, says what can change things, and never shows a description', () => {
	const job = valid();
	const d = approvalDialog(job, { connectors: [] });

	assert.ok(d.detail.includes('Figma (127.0.0.1:3845)'));
	assert.ok(d.detail.includes('create_frame') && d.detail.includes('get_file'));
	assert.match(d.detail, /Can change things: .*create_frame/);
	assert.ok(d.detail.includes('get_file (the server says it only reads)')); // shown, but still counted as able to change things
	assert.ok(!d.detail.includes('Create a frame.') && !d.detail.includes('Get a file by id.'));
	assert.ok(d.detail.length < 900);

	const mixed = approvalDialog(clone(FP2.find((v) => v.label === 'a built-in source with accounts next to an outside server').job), { connectors: [] });

	assert.ok(mixed.detail.includes('Google: a@x.com, b@y.com'));
	assert.match(mixed.detail, /Only reads: gmail_read, gmail_search/);
	assert.ok(mixed.detail.indexOf('Google') < mixed.detail.indexOf('Figma')); // both are listed, plainly, side by side
});

test('a dialog for a record that fails the check is not built', () => {
	const job = valid();

	job.tools.sources[0].grants[0].basis.name = 'other';
	assert.throws(() => approvalDialog(job, { connectors: [] }), /looks changed/);
});
