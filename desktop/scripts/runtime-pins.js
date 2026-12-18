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
		if (!p.licenseSource || !Array.isArray(p.licenseSource.files) || !p.licenseSource.files.length) throw new Error(`runtime-pins.json: ${key}.licenseSource needs files`);
	}
	// the committed license texts must come from the same release as the binaries
	const ls = pins.python.licenseSource;

	if (ls.version !== pins.python.version || ls.release !== pins.python.release) throw new Error('runtime-pins.json: python.licenseSource is not the pinned Python version and release');
	if (!SHA.test(ls.sha256) || !ls.archive.includes(`${ls.version}+${ls.release}`)) throw new Error('runtime-pins.json: python.licenseSource needs the full archive name and its sha256');
	if (pins.llama.licenseSource.tag !== pins.llama.version) throw new Error('runtime-pins.json: llama.licenseSource.tag is not the pinned llama.cpp build');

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

/**
 * The llama-server flags run.sh passes: the words that start with - in the llama-server command line and in the
 * spec_args / mm_args / tool_args lists. One place, so the staging check cannot drift from run.sh.
 */
function flagsPassedByRunSh(text) {
	const flags = new Set();
	const lines = text.split('\n');
	const take = (chunk) => {
		for (const m of chunk.replace(/\$\{[^}]*\}/g, '').matchAll(/(?:^|[\s(])(--?[A-Za-z][A-Za-z0-9-]*)(?=[\s)]|$)/g)) flags.add(m[1]);
	};

	for (let i = 0; i < lines.length; i++) {
		const list = lines[i].match(/\b(?:spec|mm|tool)_args\+?=\((.*?)\)/);

		if (list) take(list[1]);
		if (/^(?:\$\{wrap_cmd\[@\]\+"\$\{wrap_cmd\[@\]\}"\} )?"\$LLAMA_SERVER" -m /.test(lines[i])) {  // run.sh may start it under sandbox-exec (the wrap_cmd prefix)
			let j = i;

			for (; j < lines.length; j++) {
				take(lines[j].replace(/^(?:\$\{wrap_cmd\[@\]\+"\$\{wrap_cmd\[@\]\}"\} )?"\$LLAMA_SERVER"/, '').replace(/>\s*>\(.*$/, ''));
				if (!lines[j].trimEnd().endsWith('\\')) break;
			}
		}
	}

	return [...flags].sort();
}

/** Flags (whole words, so --tools-runtime does not stand in for --tools) and values missing from `llama-server --help`. */
function missingFromHelp(help, flags, values = {}) {
	const words = new Set(help.split(/[\s,[\]|=<>()]+/).filter(Boolean));
	const missing = flags.filter((f) => !words.has(f));

	for (const [flag, value] of Object.entries(values)) if (!words.has(value)) missing.push(`${flag} ${value}`);

	return missing;
}

/**
 * Where a path really ends up (joined as text, never normalised first, because ".." after a link means the link's folder): every component is looked at, and a symlink met on the way (not only the last one) is
 * followed, so "d/../../q" through a link d is placed where the OS would place it. A part that does not exist yet is kept as text.
 */
function realPath(start, hops = 0) {
	if (hops > 40) return null;
	let current = path.parse(start).root;

	for (const part of start.slice(current.length).split(path.sep).filter(Boolean)) {
		if (part === '.') continue;
		if (part === '..') {
			current = path.dirname(current);
			continue;
		}
		const next = path.join(current, part);
		let target = null;

		try {
			if (fs.lstatSync(next).isSymbolicLink()) target = fs.readlinkSync(next);
		} catch {
			target = null; // does not exist (yet): plain text from here on
		}
		if (target === null) {
			current = next;
			continue;
		}
		const resolved = realPath(path.isAbsolute(target) ? target : `${current}${path.sep}${target}`, hops + 1);

		if (resolved === null) return null;
		current = resolved;
	}

	return current;
}

/** Symlinks under dir that point outside it (absolute targets, or any route that really ends outside). "link -> target" strings. */
function unsafeLinks(dir) {
	const bad = [];
	const root = fs.realpathSync(dir);
	const walk = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const full = path.join(d, e.name);

			if (e.isSymbolicLink()) {
				const target = fs.readlinkSync(full);
				const real = path.isAbsolute(target) ? null : realPath(`${d}${path.sep}${target}`);

				if (real === null || !(real === root || real.startsWith(root + path.sep))) bad.push(`${path.relative(root, full)} -> ${target}`);
			} else if (e.isDirectory()) walk(full);
		}
	};

	walk(root);

	return bad;
}

module.exports = { load, validate, get, flagsPassedByRunSh, missingFromHelp, unsafeLinks };

function main() {
	try {
		const [cmd, key] = process.argv.slice(2);
		const pins = validate(load());

		if (cmd === 'check-help') {
			// stdin: the output of llama-server --help; key: the run.sh whose flags must all be known
			const missing = missingFromHelp(fs.readFileSync(0, 'utf8'), flagsPassedByRunSh(fs.readFileSync(key, 'utf8')), pins.llama.requiredFlagValues);

			if (missing.length) throw new Error(`this llama-server build does not know: ${missing.join(' ')} (run.sh passes it). Pick another build in runtime-pins.json.`);

			return;
		}
		if (cmd === 'check-links') {
			const bad = unsafeLinks(key);

			if (bad.length) throw new Error(`${key} has symlinks that leave it: ${bad.join('; ')}`);

			return;
		}
		if (cmd === 'flags') return console.log(flagsPassedByRunSh(fs.readFileSync(key, 'utf8')).join('\n'));
		if (cmd !== 'get' || !key) throw new Error('usage: runtime-pins.js get <key> | flags <run.sh> | check-help <run.sh> | check-links <dir>');
		const v = get(pins, key);

		console.log(Array.isArray(v) ? v.join('\n') : String(v));
	} catch (e) {
		console.error(e.message);
		process.exit(1);
	}
}

if (require.main === module) main();
