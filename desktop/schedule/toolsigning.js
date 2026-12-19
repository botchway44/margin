'use strict';
// Tool hashes and fingerprint v2 (store/src/chatstore/toolsources/jobtools.py), recomputed HERE from the job record.
// The rule: everything the approval dialog shows is inside the fingerprint, and this app checks every tool's hash itself, so a
// hand-edited jobs.json can never show a harmless description while the person signs a harmful tool's hash.
// Shared vectors: store/tests/vectors/tool-hash-vectors.json and store/tests/vectors/fingerprint-v2.json (both sides are tested against them).
const crypto = require('node:crypto');

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const SOURCE_KEYS = ['grants', 'identity', 'instances', 'label', 'origin', 'source'];
const GRANT_KEYS = ['basis', 'hash', 'name', 'readOnly'];
const READ_LABELS = ['yes', 'claimed', 'no'];
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const REFUSED = "this task's record looks changed: open it again";

const bytes = (text) => Buffer.from(text, 'utf8');
const byBytes = (a, b) => Buffer.compare(bytes(a), bytes(b));

function writeText(text) {
	if (typeof text.isWellFormed === 'function' && !text.isWellFormed()) throw new Error('a text with a broken character cannot be signed');

	return JSON.stringify(text); // the same escapes as the store: \" \\ \b \f \n \r \t and lower-case \u00xx for the other controls
}

function write(value) {
	if (value === null) return 'null';
	if (value === true) return 'true';
	if (value === false) return 'false';

	if (typeof value === 'number') {
		if (!Number.isFinite(value) || !Number.isInteger(value)) throw new Error('a decimal number cannot be signed (it is written differently in different programs)');
		if (Math.abs(value) > MAX_SAFE) throw new Error('a whole number is too large to be signed exactly');

		return String(value);
	}

	if (typeof value === 'string') return writeText(value);
	if (Array.isArray(value)) return `[${value.map(write).join(',')}]`;

	if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
		const keys = Object.keys(value).sort(byBytes); // code point order = UTF-8 byte order, the same as the store

		return `{${keys.map((k) => `${writeText(k)}:${write(value[k])}`).join(',')}}`;
	}

	throw new Error('this kind of value cannot be signed');
}

/** The one way a record is written to be hashed: keys in code point order, no spaces, UTF-8, whole numbers only. */
function canonicalJson(value) {
	return bytes(write(value));
}

const toolHash = (basis) => crypto.createHash('sha256').update(canonicalJson(basis)).digest('hex');
const isV2 = (job) => !!job && typeof job === 'object' && !!job.tools && typeof job.tools === 'object' && !Array.isArray(job.tools);
const plain = (x) => typeof x === 'string' && !HIDDEN.test(x);
const sameKeys = (obj, keys) => !!obj && typeof obj === 'object' && !Array.isArray(obj) && JSON.stringify(Object.keys(obj).sort()) === JSON.stringify(keys);
const inOrder = (list) => list.every((x, i) => i === 0 || byBytes(list[i - 1], x) < 0); // sorted and no repeats

/** Throws unless the job's `tools` is exactly the record the store writes: the known fields only, in order, every hash the hash of its text,
 *  and nothing but Margin's own code called "only reads". The same checks as the store's record_ok. */
function verifyRecord(job) {
	const record = job.tools;
	const fail = () => { throw new Error(REFUSED); };

	try {
		if (!sameKeys(record, ['sources', 'v']) || record.v !== 2 || !Array.isArray(record.sources) || 'access' in job) fail();
		if (!inOrder(record.sources.map((s) => (s && typeof s.source === 'string' ? s.source : '￿')))) fail();

		for (const source of record.sources) {
			if (!sameKeys(source, SOURCE_KEYS) || !/^[A-Za-z0-9_-]{1,70}$/.test(source.source)) fail();
			if (!['label', 'origin', 'identity'].every((k) => plain(source[k])) || !source.identity.includes('|')) fail();
			if (!Array.isArray(source.instances) || !source.instances.every((a) => typeof a === 'string') || !inOrder(source.instances)) fail();
			if (!Array.isArray(source.grants) || !source.grants.length || !inOrder(source.grants.map((g) => (g && typeof g.name === 'string' ? g.name : '￿')))) fail();

			for (const grant of source.grants) {
				if (!sameKeys(grant, GRANT_KEYS) || typeof grant.name !== 'string' || !READ_LABELS.includes(grant.readOnly)) fail();
				if (grant.readOnly === 'yes' && !source.identity.startsWith('builtin|')) fail(); // an outside tool is never "only reads": that is Margin's word for its own code
				if (!grant.basis || typeof grant.basis !== 'object' || grant.basis.name !== grant.name || !/^[0-9a-f]{64}$/.test(String(grant.hash)) || toolHash(grant.basis) !== grant.hash) fail();
			}
		}
	} catch (error) {
		throw new Error(REFUSED, { cause: error });
	}
}

/** The same fingerprint the store computes for a job that holds tools: length-prefixed parts, all 256 bits. Refuses a record that fails verifyRecord. */
function fingerprintV2(job) {
	verifyRecord(job);

	const parts = [bytes('fp2'), ...['name', 'prompt', 'schedule'].map((k) => bytes(String(job[k] ?? '')))];
	const sources = [...job.tools.sources].sort((a, b) => byBytes(a.source, b.source));

	for (const s of sources) parts.push(bytes('source'), bytes(s.source), bytes(s.label), bytes(s.origin), bytes(s.identity), bytes([...s.instances].sort(byBytes).join(',')));

	for (const s of sources) {
		for (const g of [...s.grants].sort((a, b) => byBytes(a.name, b.name))) parts.push(bytes('tool'), bytes(s.source), bytes(g.name), bytes(g.readOnly), bytes(g.hash));
	}

	const prefix = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

	return crypto.createHash('sha256').update(Buffer.concat(parts.flatMap((p) => [prefix(p.length), p]))).digest('hex');
}

module.exports = { canonicalJson, toolHash, verifyRecord, fingerprintV2, isV2 };
