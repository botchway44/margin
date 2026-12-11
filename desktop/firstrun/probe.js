// What this Mac can handle: memory, free disk on the data folder's drive, chip. Nothing here leaves the Mac.
// The real readings are injectable so tests need no machine; MARGIN_PROBE (JSON) overrides them only when MARGIN_TEST=1.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The nearest folder at or above `dir` that exists (the data folder may not have been made yet). */
function nearestExisting(dir) {
	let here = path.resolve(dir);
	while (!fs.existsSync(here)) {
		const up = path.dirname(here);
		if (up === here) break;
		here = up;
	}
	return here;
}

function override(env) {
	if (env.MARGIN_TEST !== '1' || !env.MARGIN_PROBE) return null;
	try {
		const { ramBytes, freeDiskBytes, arch, chip } = JSON.parse(env.MARGIN_PROBE);
		// a missing arch is unknown (null), never assumed to be Apple silicon
		return { ramBytes, freeDiskBytes, arch: typeof arch === 'string' ? arch : null, chip: typeof chip === 'string' ? chip : '' };
	} catch {
		return null;
	}
}

/** { ramBytes, freeDiskBytes, arch, chip } for the Mac that holds `dataDir`. */
function probe(dataDir, parts = {}) {
	const env = parts.env || process.env;
	const forced = override(env);
	if (forced) return forced;
	const totalmem = parts.totalmem || os.totalmem;
	const statfs = parts.statfs || fs.statfsSync;
	const cpus = parts.cpus || os.cpus;
	const existing = parts.existing || nearestExisting;
	let freeDiskBytes = null; // unknown when the disk cannot be read; the chooser then refuses instead of guessing
	try {
		const stat = statfs(existing(dataDir));
		freeDiskBytes = stat.bavail * stat.bsize;
	} catch {
		freeDiskBytes = null;
	}
	const first = cpus()[0];
	return {
		ramBytes: totalmem(),
		freeDiskBytes,
		arch: parts.arch || process.arch,
		chip: first ? first.model : '',
	};
}

module.exports = { probe, nearestExisting };
