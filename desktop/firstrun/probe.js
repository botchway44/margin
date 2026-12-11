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
		return { ramBytes, freeDiskBytes, arch, chip };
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
	const stat = statfs(existing(dataDir));
	const first = cpus()[0];
	return {
		ramBytes: totalmem(),
		freeDiskBytes: stat.bavail * stat.bsize,
		arch: parts.arch || process.arch,
		chip: first ? first.model : '',
	};
}

module.exports = { probe, nearestExisting };
