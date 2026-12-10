#!/usr/bin/env node
// Reads runtime-pins.json for stage-runtime.sh (no jq needed on the build Mac).
//   node runtime-pins.js get python.url     one value (arrays: one item per line)
// Exits 1 with a plain message when a key is missing or the pins are malformed.
const fs = require('node:fs');
const path = require('node:path');

const SHA = /^[0-9a-f]{64}$/;

function load(file = process.env.MARGIN_RUNTIME_PINS || path.join(__dirname, 'runtime-pins.json')) {
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Throws a plain sentence when a pin could not be trusted: not https, not a 64-digit sha256, no bytes. */
function validate(pins) {
	if (pins.arch !== 'arm64') throw new Error('runtime-pins.json: arch must be arm64');
	for (const key of ['python', 'llama']) {
		const p = pins[key];

		if (!p) throw new Error(`runtime-pins.json: missing "${key}"`);
		if (!/^https:\/\//.test(p.url)) throw new Error(`runtime-pins.json: ${key}.url must be https`);
		if (!SHA.test(p.sha256)) throw new Error(`runtime-pins.json: ${key}.sha256 must be 64 hex digits`);
		if (!Number.isInteger(p.bytes) || p.bytes <= 0) throw new Error(`runtime-pins.json: ${key}.bytes must be a positive number`);
		if (!p.license || !p.topDir || !p.version) throw new Error(`runtime-pins.json: ${key} needs version, license and topDir`);
	}

	return pins;
}

function get(pins, dotted) {
	let v = pins;

	for (const k of dotted.split('.')) {
		if (v === null || typeof v !== 'object' || !(k in v)) throw new Error(`runtime-pins.json: no "${dotted}"`);
		v = v[k];
	}

	return v;
}

module.exports = { load, validate, get };

if (require.main === module) {
	try {
		const [cmd, key] = process.argv.slice(2);
		const pins = validate(load());

		if (cmd !== 'get' || !key) throw new Error('usage: runtime-pins.js get <key>');
		const v = get(pins, key);

		console.log(Array.isArray(v) ? v.join('\n') : String(v));
	} catch (e) {
		console.error(e.message);
		process.exit(1);
	}
}
